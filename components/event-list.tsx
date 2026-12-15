import {Photo} from '@/components/photo'
import type {PublicEvent} from '@/lib/events'
import {formatEventDay, formatEventTime, formatMoney} from '@/lib/event-format'
import {labels} from '@/lib/host'

export function EventList({events}: {events: PublicEvent[]}) {
  return (
    <div className="event-list">
      {events.map(event => (
        <article key={event.id}>
          <a className="event-card" href={`/${event.slug}`} aria-label={`${labels.viewEvent}: ${event.title}`}>
            {event.image && <div className="card-cover"><Photo src={event.image} alt={event.imageAlt ?? ''} width={640} height={480} /></div>}
            <h3>{event.title}</h3>
            <time dateTime={event.startAt}>{formatEventDay(event.startAt, event.timeZone, true)} · {formatEventTime(event)}</time>
            <p>{event.publicLocation}</p>
            <div className="card-bottom">
              <span>{formatMoney(event.priceMinor, event.currency)}{event.status === 'sold-out' && <span className="sold-out"> · {labels.soldOut}</span>}</span>
              <span className="card-link">{labels.viewEvent} <span aria-hidden="true">↗</span></span>
            </div>
          </a>
        </article>
      ))}
    </div>
  )
}
