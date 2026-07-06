// Lightweight Open Graph scraper — fetches a saved page and pulls the social
// preview metadata (image / title / description) plus source provenance
// (domain / favicon / site name). No DOM library: a saved card only needs a
// thumbnail and a title, so a bounded HTML fetch + tag parse is the honest,
// dependency-free amount of work. Always fails soft (returns nulls) so a slow
// or hostile page can never break enrichment.
//
// `image` is a *candidate* only — callers must pass it through `verifyImage`
// before persisting, so `image_url` in the database always means "verified".

export interface ScrapedMeta {
  image: string | null
  imageWidth: number | null
  imageHeight: number | null
  title: string | null
  description: string | null
  favicon: string | null
  siteName: string | null
  domain: string | null
}

const EMPTY: ScrapedMeta = {
  image: null, imageWidth: null, imageHeight: null,
  title: null, description: null,
  favicon: null, siteName: null, domain: null,
}

const UA = 'Mozilla/5.0 (compatible; mymind-bot/1.0; +https://mymind.com)'

/** Decode the handful of HTML entities that appear in attribute values. */
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, m =>
      ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' })[m]!)
}

/** Parse every <meta>/<link> tag of one kind into an attribute bag. */
function parseTags(html: string, tag: 'meta' | 'link'): Record<string, string>[] {
  const matches = html.match(new RegExp(`<${tag}\\b[^>]*>`, 'gi')) ?? []
  return matches.map((raw) => {
    const attrs: Record<string, string> = {}
    for (const m of raw.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      attrs[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? ''
    }
    return attrs
  })
}

/** First matching `content` across og:/twitter:/name keys, in priority order. */
function pick(tags: Record<string, string>[], keys: string[]): string | null {
  for (const key of keys) {
    const tag = tags.find(a => (a.property === key || a.name === key) && a.content)
    if (tag?.content) return decodeEntities(tag.content.trim())
  }
  return null
}

/** Parse a positive integer from meta content, or null (og dims arrive as strings). */
function posInt(s: string | null): number | null {
  if (!s) return null
  const n = Number.parseInt(s, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Hostname without a leading `www.`, or null for an unparseable URL. */
export function domainOf(url: string): string | null {
  try { return new URL(url).hostname.replace(/^www\./, '') || null } catch { return null }
}

/** <link rel="icon"…> in preference order, absolute; falls back to /favicon.ico. */
function pickFavicon(links: Record<string, string>[], base: string): string | null {
  const byRel = (rel: string) =>
    links.find(a => (a.rel ?? '').toLowerCase().split(/\s+/).includes(rel) && a.href)?.href
  const href = byRel('icon') ?? byRel('shortcut') ?? byRel('apple-touch-icon')
  try { return new URL(href ?? '/favicon.ico', base).href } catch { return null }
}

export async function scrapeOpenGraph(url: string): Promise<ScrapedMeta> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        // Some sites only emit OG tags for "real" browsers/crawlers.
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) return { ...EMPTY, domain: domainOf(url) }
    // Resolve relative URLs against the *final* location, not the original.
    const base = res.url || url
    if (!(res.headers.get('content-type') ?? '').includes('text/html')) {
      return { ...EMPTY, domain: domainOf(base) }
    }

    // Cap the read — OG tags live in <head>; no need to parse a whole article.
    const html = (await res.text()).slice(0, 250_000)
    const tags = parseTags(html, 'meta')

    let image = pick(tags, ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'])
    // Resolve protocol-relative and root-relative image URLs against the page.
    if (image) {
      try { image = new URL(image, base).href } catch { image = null }
    }
    // og:image:width/height let the client reserve card space (no layout shift on
    // load). Only meaningful alongside an image; kept null otherwise.
    const imageWidth = image ? posInt(pick(tags, ['og:image:width', 'twitter:image:width'])) : null
    const imageHeight = image ? posInt(pick(tags, ['og:image:height', 'twitter:image:height'])) : null

    const title = pick(tags, ['og:title', 'twitter:title'])
      ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim()
      ?? null
    const description = pick(tags, ['og:description', 'twitter:description', 'description'])
    const siteName = pick(tags, ['og:site_name'])
    const favicon = pickFavicon(parseTags(html, 'link'), base)

    return { image, imageWidth, imageHeight, title, description, favicon, siteName, domain: domainOf(base) }
  } catch {
    return { ...EMPTY, domain: domainOf(url) }
  }
}

/** Assure a card visual: 2xx + image/* + a body beyond tracking-pixel size.
 *  Reads at most the first ~KBs of the stream, then cancels. Fails soft. */
export async function verifyImage(url: string): Promise<boolean> {
  const MIN_BYTES = 1024
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, 'Accept': 'image/*' },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return false
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!type.startsWith('image/')) return false
    if (type.startsWith('image/svg')) return true // vector: size ≠ substance

    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > 0) return declared > MIN_BYTES

    const reader = res.body?.getReader()
    if (!reader) return false
    let seen = 0
    while (seen <= MIN_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      seen += value.byteLength
    }
    reader.cancel().catch(() => {})
    return seen > MIN_BYTES
  } catch {
    return false
  }
}
