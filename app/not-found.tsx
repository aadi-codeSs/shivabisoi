import {Masthead} from '@/components/masthead'
import {labels} from '@/lib/host'

export default function NotFound() {
  return (
    <>
      <Masthead />
      <main className="not-found page-gutters">
        <h1>{labels.notFound}</h1>
        <a className="text-link" href="/#events">{labels.viewUpcoming} <span aria-hidden="true">↗</span></a>
      </main>
    </>
  )
}
