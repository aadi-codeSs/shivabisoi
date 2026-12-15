import {HomeMotion} from '@/components/home-motion'
import {Masthead} from '@/components/masthead'
import {Photo} from '@/components/photo'
import {Policy} from '@/components/policy'
import {MoreBiography} from '@/components/host-bio'
import {EventList} from '@/components/event-list'
import {listUpcoming} from '@/lib/events'
import {host, labels} from '@/lib/host'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const events = await listUpcoming()
  return (
    <HomeMotion>
      <section className="opening" aria-labelledby="opening-title">
        <Masthead home />
        {host.photos.map((photo, index) => (
          <div key={photo.src} className={`photo-crop collage-${index + 1}`}>
            <Photo {...photo} className="collage" width={415} height={415} priority={index === 0} eager />
          </div>
        ))}
        <div className="opening-copy">
          <h1 id="opening-title">{host.headline.map(line => (
            <span key={line}><span>{line}</span></span>
          ))}</h1>
          <a className="events-jump" href="/#events">{labels.viewEvents}</a>
        </div>
      </section>

      <section className="about" id="about" tabIndex={-1} aria-labelledby="host-heading">
        <div className="portrait-track">
          <div className="about-composition">
            <div className="about-statement">
              <span>{host.statement[0]}</span>{' '}<span>{host.statement[1]}</span>
            </div>
            <Photo {...host.portrait} className="portrait" width={960} height={1440} />
          </div>
        </div>
        <div className="about-bio">
          <h2 id="host-heading">{host.name}</h2>
          <p>{host.bio}</p>
          {host.extendedBio && <MoreBiography content={host.extendedBio} more={labels.readMore} less={labels.showLess} />}
        </div>
      </section>

      <section className="expectations page-gutters" aria-labelledby="expectations-title">
        <h2 id="expectations-title" className="eyebrow">{labels.expectations}</h2>
        <div className="characteristics">
          {host.characteristics.map(item => (
            <div className="characteristic" key={item.title}>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="events page-gutters" id="events" tabIndex={-1} aria-labelledby="events-heading">
        <h2 id="events-heading">{labels.upcoming}</h2>
        {events[0]?.priceVersion === 'preview' && (
          <p className="preview-note">{labels.preview}</p>
        )}
        {events.length ? (
          <EventList events={events} />
        ) : <p>{labels.noEvents}</p>}
      </section>

      <footer className="site-footer page-gutters" id="contact" role="contentinfo" tabIndex={-1}>
        <div className="footer-contact">
          <a className="wordmark" href="/" aria-label={`${host.name}, ${labels.home}`}>{host.wordmark}</a>
          <a href={`mailto:${host.supportEmail}`}>{host.supportEmail}</a>
          {host.socials.map(({label, url}) => <a key={label} href={url}>{label}</a>)}
        </div>
        <div className="footer-policies">
          <span>© {new Date().getFullYear()} {host.name}</span>
          <Policy kind="privacy" />
          <Policy kind="cancellation" />
        </div>
      </footer>
    </HomeMotion>
  )
}
