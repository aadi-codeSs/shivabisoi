type EventDate = {startAt: string; endAt: string; timeZone: string}

export function formatMoney(amount: number, currency: string) {
  const {maximumFractionDigits: digits = 2} = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency,
  }).resolvedOptions()
  const units = amount / 10 ** digits
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency,
    minimumFractionDigits: Number.isInteger(units) ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(units)
}

export function formatEventDay(date: string, timeZone: string, compact = false) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: compact ? 'short' : 'long',
    day: 'numeric',
    month: compact ? 'short' : 'long',
    ...(!compact && {year: 'numeric'}),
  }).format(new Date(date))
}

export function formatEventTime({startAt, endAt, timeZone}: EventDate) {
  const displayStart = new Date(startAt)
  const displayEnd = new Date(endAt)
  const clock = new Intl.DateTimeFormat('en-GB', {timeZone, hour: 'numeric', minute: '2-digit', hour12: true})
  const zoned = new Intl.DateTimeFormat('en-GB', {timeZone, timeZoneName: 'short', hour: 'numeric'})
  const zoneLabel = (date: Date) => timeZone === 'Asia/Kolkata' ? 'IST' : (
    zoned.formatToParts(date).find(({type}) => type === 'timeZoneName')?.value ?? timeZone
  )
  const zoneStart = zoneLabel(displayStart)
  const zoneEnd = zoneLabel(displayEnd)
  const sameDay = formatEventDay(startAt, timeZone) === formatEventDay(endAt, timeZone)
  if (sameDay && zoneStart === zoneEnd) {
    return `${clock.formatRange(displayStart, displayEnd)} ${zoneEnd}`
  }
  return `${clock.format(displayStart)} ${zoneStart} – ${sameDay ? '' : `${formatEventDay(endAt, timeZone, true)}, `}${clock.format(displayEnd)} ${zoneEnd}`
}
