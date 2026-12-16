export const eventSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const labelKeys = [
  'siteTitle', 'siteDescription', 'menu', 'about', 'events', 'contact', 'viewEvents',
  'readMore', 'showLess', 'expectations', 'upcoming', 'noEvents', 'preview', 'related',
  'home', 'siteNavigation', 'notFound', 'eventPreview', 'viewEvent', 'soldOut', 'hostedBy',
  'addressNote', 'contactHost', 'privacy', 'cancellation', 'name', 'email', 'pay',
  'priceNote', 'emailHelp', 'previewHelp', 'viewUpcoming', 'closed', 'cancelled', 'past',
  'invalidEmail', 'missingName', 'longName', 'opening', 'checkStatus', 'resume', 'retry',
  'held', 'paymentFailed', 'paymentCancelled', 'expired', 'unavailable', 'checkoutLoadError',
  'checkoutOpenError', 'statusError', 'recheckError', 'priceChanged', 'temporarilyHeld',
  'uncertain', 'review', 'refunded', 'reference', 'confirmed', 'emailSent', 'emailDelayed',
  'guest', 'event', 'when', 'venue', 'totalPaid', 'onePlace', 'copyCode', 'copied',
  'copyFallback', 'doorInstruction',
] as const

export type SiteLabels = Record<typeof labelKeys[number], string>

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Expected an object at ${path}.`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, path: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.includes('\0')) {
    throw new Error(`Check the text at ${path}.`)
  }
  return value.trim()
}

// Only the keys on the public label list can be serialized into client props.
function strings<const K extends string>(value: unknown, path: string, keys: readonly K[]) {
  const source = object(value, path)
  const result = {} as Record<K, string>
  for (const key of keys) result[key] = text(source[key], `${path}.${key}`)
  return result
}

function list(value: unknown, path: string, count?: number): unknown[] {
  if (!Array.isArray(value) || (count !== undefined && value.length !== count)) {
    throw new Error(`Expected a list${count === undefined ? '' : ' of ' + count + ' items'} at ${path}.`)
  }
  return value
}

function photo(value: unknown, path: string, decorative = false) {
  const data = object(value, path)
  const src = text(data.src, `${path}.src`)
  if (!/^\/images\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:avif|jpg|jpeg|png|webp)$/.test(src)) {
    throw new Error(`Use a local image under /images/ for ${path}.`)
  }
  return {src, alt: text(data.alt, `${path}.alt`, decorative)}
}

function parseHost(value: unknown) {
  const data = object(value, 'host')
  const fields = strings(data, 'host', ['name', 'wordmark', 'bio', 'supportEmail'])
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.supportEmail)) throw new Error('Check host.supportEmail.')
  const lines = (key: string) => list(data[key], `host.${key}`, 2).map(line => text(line, `host.${key}`))
  const socials = list(data.socials, 'host.socials').map((item, index) => {
    const link = strings(item, `host.socials[${index}]`, ['label', 'url'])
    if (!URL.canParse(link.url) || new URL(link.url).protocol !== 'https:') {
      throw new Error(`Use an HTTPS link for host.socials[${index}].`)
    }
    return link
  })
  return {
    ...fields,
    headline: typeof data.headline === 'string'
      ? [text(data.headline, 'host.headline')]
      : lines('headline'),
    statement: lines('statement'),
    extendedBio: text(data.extendedBio ?? '', 'host.extendedBio', true),
    photos: list(data.photos, 'host.photos', 5).map((item, i) => photo(item, `host.photos[${i}]`, true)),
    portrait: photo(data.portrait, 'host.portrait'),
    characteristics: list(data.characteristics, 'host.characteristics', 4).map((item, i) =>
      strings(item, `host.characteristics[${i}]`, ['title', 'description'])),
    policies: strings(data.policies, 'host.policies', ['privacy', 'cancellation']),
    socials,
  }
}

export function parseSiteContent(input: unknown) {
  const data = object(input, 'site-content.json')
  const confirmationEmail = strings(data.confirmationEmail, 'confirmationEmail',
    ['subject', 'greeting', 'message', 'paid', 'code', 'support'])
  if (!confirmationEmail.code.includes('{code}')) throw new Error('Include {code} in confirmationEmail.code.')
  return {
    host: parseHost(data.host),
    labels: strings(data.labels, 'labels', labelKeys),
    confirmationEmail,
    events: data.events,
  }
}
