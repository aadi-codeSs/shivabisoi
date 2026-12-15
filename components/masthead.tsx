import {host} from '@/lib/host'
import {Menu} from './menu'

export function Masthead({home = false}: {home?: boolean}) {
  return (
    <header className="masthead page-gutters">
      <a className="wordmark" href="/" aria-label={`${host.name}, home`}><span>{host.wordmark}</span></a>
      {home ? <Menu /> : <a className="back-events" href="/#events">Events</a>}
    </header>
  )
}
