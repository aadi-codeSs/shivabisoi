import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import {BookingForm} from '@/components/booking-form'
import {Masthead} from '@/components/masthead'
import {Photo} from '@/components/photo'
import {Policy} from '@/components/policy'
import {formatEventDay, formatEventTime, formatMoney} from '@/lib/event-format'
import {getPublicEvent, showingEventPreviews} from '@/lib/events'
import {host} from '@/lib/host'

export const dynamic = 'force-dynamic'

type PageProps = {params: Promise<{slug: string}>}

export async function generateMetadata({params}: PageProps): Promise<Metadata> {
  const {slug} = await params
  const event = await getPublicEvent(slug)
  if (!event) return {title: 'Event not found', robots: {index: false, follow: true}}

  const preview = showingEventPreviews()
  const description = `${preview ? 'Event preview · ' : ''}${formatEventDay(event.startAt, event.timeZone)} · ${formatEventTime(event)} · ${event.publicLocation}`
  const url = `/${event.slug}`
  return {
    title: event.title,
    description,
    robots: preview ? {index: false, follow: true} : undefined,
    alternates: {canonical: url},
    openGraph: {
      title: event.title,
      description,
      url,
      type: 'website',
      images: event.image ? [{url: event.image, alt: event.imageAlt ?? undefined}] : undefined,
    },
  }
}

export default async function EventPage({params}: PageProps) {
  const {slug} = await params
  const event = await getPublicEvent(slug)
  if (!event) notFound()

  return (
    <>
      <Masthead />
      <main className="event-page page-gutters">
        <div className="event-heading">
          <h1>{event.title}</h1>
          <a className="byline" href="/#about">Hosted by {host.name}</a>
        </div>

        {event.image && <figure className="event-cover"><Photo src={event.image} alt={event.imageAlt ?? ''} width={960} height={720} priority /></figure>}

        <div className="event-body">
          <div className="event-facts">
            <time dateTime={event.startAt}>{formatEventDay(event.startAt, event.timeZone)}<br />{formatEventTime(event)}</time>
            <p><span>{event.publicLocation}</span>{event.hasPrivateAddress && <small>Exact address sent after booking</small>}</p>
          </div>
          <p className="event-description">{event.description}</p>
          {event.details && <p className="event-details">{event.details}</p>}
          {showingEventPreviews() ? (
            <div className="booking-panel">
              <p className="event-price">{formatMoney(event.priceMinor, event.currency)} <span>per person · One place</span></p>
              <p className="preview-note">Event preview · Bookings are not open.</p>
              <a className="text-link" href="/#events">View upcoming events <span aria-hidden="true">↗</span></a>
            </div>
          ) : (
            <>
              <BookingForm key={event.id} event={event} />
              <div className="event-help">
                <Policy kind="cancellation" />
                <a href={`mailto:${host.supportEmail}`}>Contact the host</a>
              </div>
            </>
          )}
        </div>
      </main>
    </>
  )
}
