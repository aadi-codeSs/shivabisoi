import {Masthead} from '@/components/masthead'

export default function NotFound() {
  return (
    <>
      <Masthead />
      <main className="not-found page-gutters">
        <h1>Event not found</h1>
        <a className="text-link" href="/#events">View upcoming events <span aria-hidden="true">↗</span></a>
      </main>
    </>
  )
}
