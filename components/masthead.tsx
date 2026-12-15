import {host, labels} from '@/lib/host'
import {Menu} from './menu'

export function Masthead({home = false}: {home?: boolean}) {
  return (
    <header className="masthead page-gutters">
      <a className="wordmark" href="/" aria-label={`${host.name}, ${labels.home}`}><span>{host.wordmark}</span></a>
      {home ? (
        <Menu menu={labels.menu} navigation={labels.siteNavigation}
          links={{about: labels.about, events: labels.events, contact: labels.contact}} />
      ) : <a className="back-events" href="/#events">{labels.events}</a>}
    </header>
  )
}
