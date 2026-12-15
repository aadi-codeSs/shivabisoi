import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import {BookingForm} from '@/components/booking-form'
import {Masthead} from '@/components/masthead'
import {Photo} from '@/components/photo'
import {Policy} from '@/components/policy'
import {formatEventDay, formatEventTime} from '@/lib/event-format'
import {EventList} from '@/components/event-list'
import {getPublicEvent, listRelated} from '@/lib/events'
import {host, labels} from '@/lib/host'

export const dynamic = 'force-dynamic'

type PageProps = {params: Promise<{slug: string}>}

export async function generateMetadata({params}: PageProps): Promise<Metadata> {
  const {slug} = await params
  const event = await getPublicEvent(slug)
  if (!event) return {title: labels.notFound, robots: {index: false, follow: true}}

  const preview = event.priceVersion === 'preview'
  const description = [preview && labels.eventPreview, formatEventDay(event.startAt, event.timeZone),
    formatEventTime(event), event.publicLocation].filter(Boolean).join(' · ')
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
  const related = await listRelated(event)

  return (
    <>
      <Masthead />
      <main className="event-page page-gutters">
        <div className="event-heading">
          <h1>{event.title}</h1>
          <a className="byline" href="/#about">{labels.hostedBy} {host.name}</a>
        </div>

        {event.image && <figure className="event-cover"><Photo src={event.image} alt={event.imageAlt ?? ''} width={960} height={720} priority /></figure>}

        <div className="event-body">
          <div className="event-facts">
            <time dateTime={event.startAt}>{formatEventDay(event.startAt, event.timeZone)}<br />{formatEventTime(event)}</time>
            <p><span>{event.publicLocation}</span>{event.hasPrivateAddress && <small>{labels.addressNote}</small>}</p>
          </div>
          <p className="event-description">{event.description}</p>
          {event.details && <p className="event-details">{event.details}</p>}
          <BookingForm key={event.id} event={event} preview={event.priceVersion === 'preview'}
            host={{name: host.name, supportEmail: host.supportEmail}}
            labels={labels} />
          <div className="event-help">
            <Policy kind="cancellation" />
            <a href={`mailto:${host.supportEmail}`}>{labels.contactHost}</a>
          </div>
        </div>
        {related.length > 0 && (
          <section className="events related-events" aria-labelledby="related-heading">
            <h2 id="related-heading">{labels.related}</h2>
            <EventList events={related} />
          </section>
        )}
      </main>
    </>
  )
}
