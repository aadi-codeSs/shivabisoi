'use client'

import {useCallback, useEffect, useRef, useState} from 'react'
import type {FormEvent} from 'react'
import type {PublicEvent} from '@/lib/events'
import {formatEventDay, formatEventTime, formatMoney} from '@/lib/event-format'
import {host} from '@/lib/host'

type Guest = {name: string; email: string}
type Confirmation = {
  name: string
  title: string
  venue: string
  date: string
  endDate: string
  timeZone: string
  amount: number
  currency: string
  code: string
  emailStatus: string
}
type BookingSnapshot = {
  state: 'none' | 'held' | 'failed' | 'cancelled' | 'uncertain' | 'confirmed' | 'review' | 'refunded' | 'expired'
  reference?: string
  guest?: Guest
  confirmation?: Confirmation
}
type CheckoutOrder = Guest & {
  orderId: string
  bookingReference: string
  amount: number
  currency: string
  keyId: string
  mode: 'simulator' | 'razorpay'
  title: string
}
type ApiError = {code?: string; error?: string; priceVersion?: string; amount?: number; currency?: string}
type CheckoutPrice = {version: string; amount: number; currency: string}
type ProviderSuccess = {razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string}
type ProviderOptions = {
  key: string
  order_id: string
  amount: number
  currency: string
  name: string
  description: string
  prefill: Guest
  handler: (success: ProviderSuccess) => void
  retry: {enabled: boolean}
  modal: {ondismiss: () => void}
  theme: {color: string}
}
type RazorpayCheckout = {on(event: 'payment.failed', handler: () => void): void; open(): void; close(): void}
type RazorpayWindow = Window & {Razorpay?: new(options: ProviderOptions) => RazorpayCheckout}
type Simulation = 'capture' | 'fail' | 'delay' | 'dismiss'
type BookingState = BookingSnapshot['state']

const blockedMessage = {
  'sold-out': 'Sold out',
  closed: 'Registration closed',
  cancelled: 'Event cancelled',
  past: 'This event has ended',
}

const invalidEmail = 'Enter an email address for your confirmation.'
let providerLoading: Promise<void> | undefined

function loadProvider() {
  if ((window as RazorpayWindow).Razorpay) return Promise.resolve()
  if (providerLoading) return providerLoading

  providerLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    const timeout = window.setTimeout(failed, 12000)

    function failed() {
      window.clearTimeout(timeout)
      script.remove()
      providerLoading = undefined
      reject(new Error('Payment checkout did not load'))
    }

    script.onerror = failed
    script.onload = () => {
      window.clearTimeout(timeout)
      if (!(window as RazorpayWindow).Razorpay) return failed()
      resolve()
    }
    document.head.append(script)
  })
  return providerLoading
}

async function post(path: string, body: object) {
  const response = await fetch(path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  return {ok: response.ok, data: await response.json()}
}

function issueForState(state: BookingSnapshot['state']) {
  switch (state) {
    case 'held': return 'Your checkout is ready to resume.'
    case 'failed': return 'Payment failed. Please try again.'
    case 'cancelled': return "Payment cancelled. Your place isn't confirmed."
    case 'expired': return 'Your hold has expired. Check availability to start again.'
    default: return ''
  }
}

function ConfirmationDetails({confirmation}: {confirmation: Confirmation}) {
  const [copyStatus, setCopyStatus] = useState('')
  const time = {
    startAt: confirmation.date, endAt: confirmation.endDate ?? confirmation.date, timeZone: confirmation.timeZone,
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(confirmation.code)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Select the code to copy it.')
    }
  }

  return (
    <section aria-labelledby="confirmation-title" className="booking-panel confirmation">
      <h2 id="confirmation-title">You&apos;re on the list.</h2>
      <p role="status">{confirmation.emailStatus === 'sent'
        ? 'Your confirmation email has been sent.'
        : 'Your place is confirmed. Save this code while we retry your email.'}</p>
      <dl className="confirmation-facts">
        <div><dt>Guest</dt><dd>{confirmation.name}</dd></div>
        <div><dt>Event</dt><dd>{confirmation.title}</dd></div>
        <div><dt>When</dt><dd>{formatEventDay(time.startAt, time.timeZone)} · {formatEventTime(time)}</dd></div>
        <div><dt>Venue</dt><dd>{confirmation.venue}</dd></div>
        <div><dt>Total paid</dt><dd>{formatMoney(confirmation.amount, confirmation.currency)} · One place</dd></div>
      </dl>
      <div className="booking-code">
        <code>{confirmation.code}</code>
        <button type="button" className="text-button" onClick={copyCode}>Copy code</button>
      </div>
      <span role="status" className="copy-status">{copyStatus}</span>
      <p>Show this code at the door.</p>
      <a className="text-link" href={`mailto:${host.supportEmail}`}>{host.supportEmail}</a>
    </section>
  )
}

function Simulator({order, act, busy}: {order: CheckoutOrder; act: (outcome: Simulation) => void; busy: boolean}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])

  return (
    <dialog className="simulator" ref={dialog} aria-labelledby="simulator-heading" onCancel={event => {
      event.preventDefault()
      if (!busy) act('dismiss')
    }}>
      <p className="eyebrow">Local simulator</p>
      <h2 id="simulator-heading">Test checkout</h2>
      <p>{order.title} · {formatMoney(order.amount, order.currency)}. No money will be charged.</p>
      <div className="simulator-actions">
        <button className="pay-button" type="button" disabled={busy} onClick={() => act('capture')}>Simulate payment</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => act('fail')}>Simulate failure</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => act('delay')}>Simulate delayed payment</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => act('dismiss')}>Cancel checkout</button>
      </div>
    </dialog>
  )
}

export function BookingForm({event, preview = false}: {event: PublicEvent; preview?: boolean}) {
  const {slug} = event
  const [guest, setGuest] = useState<Guest>({name: '', email: ''})
  const [price, setPrice] = useState<CheckoutPrice>({version: event.priceVersion, amount: event.priceMinor, currency: event.currency})
  const [availability, setAvailability] = useState(event.status)
  const [snapshot, setSnapshot] = useState<BookingSnapshot>({state: 'none'})
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pollComplete, setPollComplete] = useState(false)
  const [notice, setNotice] = useState('')
  const [errors, setErrors] = useState<Partial<Guest>>({})
  const [simulator, setSimulator] = useState<CheckoutOrder>()

  const mounted = useRef(true)
  const submitting = useRef(false)
  const settling = useRef(false)
  const initialStatus = useRef<Promise<BookingState | false> | undefined>(undefined)
  const nameInput = useRef<HTMLInputElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const payButton = useRef<HTMLButtonElement>(null)
  const request = useRef<{guest: Guest; key: string} | undefined>(undefined)

  const applySnapshot = useCallback((next: BookingSnapshot) => {
    if (!mounted.current) return
    setSnapshot(next)
    setReady(true)
    if (next.state === 'expired') request.current = undefined
    const previousGuest = next.guest
    if (previousGuest) setGuest(current => ({
      name: current.name || previousGuest.name,
      email: current.email || previousGuest.email,
    }))
  }, [])

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/bookings/current?event=${encodeURIComponent(slug)}`, {
        cache: 'no-store', signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) return false
      const next: BookingSnapshot = await response.json()
      applySnapshot(next)
      return next.state
    } catch {
      return false
    }
  }, [applySnapshot, slug])

  useEffect(() => {
    mounted.current = true
    if (preview) return
    initialStatus.current ??= refresh()
    void initialStatus.current.then(state => {
      if (!state && mounted.current) setNotice('We couldn’t check your booking status. Please check again before paying.')
    })
    return () => { mounted.current = false }
  }, [preview, refresh])

  useEffect(() => {
    if (snapshot.state !== 'uncertain') return
    const deadline = Date.now() + 60000
    let delay = 1200
    let timer: number
    let active = true
    setPollComplete(false)
    const stop = window.setTimeout(() => setPollComplete(true), 60000)

    async function poll() {
      if (Date.now() >= deadline) return
      const state = settling.current ? false : await refresh()
      if ((!state || state === 'uncertain') && active) {
        delay = Math.min(delay * 2, 10000)
        timer = window.setTimeout(poll, Math.min(delay, Math.max(0, deadline - Date.now())))
      }
    }

    timer = window.setTimeout(poll, delay)
    return () => { active = false; window.clearTimeout(timer); window.clearTimeout(stop) }
  }, [refresh, snapshot.state])

  function finish() {
    submitting.current = false
    setBusy(false)
  }

  async function checkStatus() {
    setNotice('')
    if (!await refresh()) setNotice('We couldn’t check your booking status. Try again or contact the host.')
  }

  async function settle(path: string, input: object, reference: string) {
    settling.current = true
    setBusy(true)
    setNotice('')
    setSnapshot({state: 'uncertain', reference})
    try {
      const {ok, data} = await post(path, {slug, ...input})
      if (ok && data.state) applySnapshot(data as BookingSnapshot)
      else await refresh()
    } catch {
      // Keep payment locked until current status can be verified.
    } finally {
      settling.current = false
      finish()
    }
  }

  async function simulate(outcome: Simulation) {
    if (!simulator || busy) return
    setSimulator(undefined)
    await settle('/api/payments/simulator', {orderId: simulator.orderId, outcome}, simulator.bookingReference)
    if (outcome === 'fail' || outcome === 'dismiss') payButton.current?.focus()
  }

  function openRazorpay(order: CheckoutOrder) {
    const Provider = (window as RazorpayWindow).Razorpay
    if (!Provider) throw new Error('Payment checkout did not load')
    let returned = false

    function result(path: string, input: object) {
      if (returned) return
      returned = true
      void settle(path, {orderId: order.orderId, ...input}, order.bookingReference)
    }

    const checkout = new Provider({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: host.name,
      description: order.title,
      prefill: {name: order.name, email: order.email},
      theme: {color: '#2457CE'},
      retry: {enabled: false},
      handler: success => result('/api/payments/verify', {
        paymentId: success.razorpay_payment_id,
        signature: success.razorpay_signature,
      }),
      modal: {ondismiss: () => result('/api/payments/status', {action: 'dismiss'})},
    })
    checkout.on('payment.failed', () => {
      result('/api/payments/status', {action: 'fail'})
      checkout.close()
    })
    checkout.open()
  }

  function showErrors(next: Partial<Guest>) {
    setErrors(next)
    if (next.name) nameInput.current?.focus()
    else if (next.email) emailInput.current?.focus()
  }

  async function showCheckoutError(data: ApiError) {
    const unavailable = {sold_out: 'sold-out', closed: 'closed', cancelled: 'cancelled', past: 'past'} as const
    if (data.code === 'price_changed' && data.priceVersion && data.amount !== undefined && data.currency) {
      setPrice({version: data.priceVersion, amount: data.amount, currency: data.currency})
      request.current = undefined
      setNotice('The price has changed. Review the new total and tap Pay again to continue.')
    } else if (data.code && Object.hasOwn(unavailable, data.code)) {
      setAvailability(unavailable[data.code as keyof typeof unavailable])
    } else if (data.code === 'uncertain' || data.code === 'existing_booking') {
      if (!await refresh()) setSnapshot({state: 'uncertain'})
    } else if (data.code === 'invalid_email') {
      showErrors({email: invalidEmail})
    } else if (data.code === 'invalid_name') {
      showErrors({name: data.error ?? 'Enter a name of 100 characters or fewer.'})
    } else {
      setNotice(data.error ?? 'Payment checkout is unavailable. Please try again.')
    }
  }

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault()
    if (submitting.current || !ready || availability !== 'open') return

    const name = guest.name.trim()
    const email = guest.email.trim()
    const nextErrors: Partial<Guest> = {}
    if (!name) nextErrors.name = 'Enter your name.'
    else if ([...name].length > 100) nextErrors.name = 'Enter a name of 100 characters or fewer.'
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) nextErrors.email = invalidEmail
    showErrors(nextErrors)
    if (nextErrors.name || nextErrors.email) return

    setGuest({name, email})
    if (request.current?.guest.name !== name || request.current?.guest.email !== email) {
      request.current = {guest: {name, email}, key: crypto.randomUUID()}
    }
    submitting.current = true
    setBusy(true)
    setNotice('')
    let order: CheckoutOrder | undefined

    try {
      const {ok, data} = await post('/api/checkout', {slug, name, email, priceVersion: price.version, requestKey: request.current.key})
      if (!ok) {
        await showCheckoutError(data as ApiError)
        finish()
        return
      }
      const checkoutOrder = data as CheckoutOrder
      order = checkoutOrder
      if (checkoutOrder.mode === 'simulator') {
        setBusy(false)
        setSimulator(checkoutOrder)
      } else {
        await loadProvider()
        openRazorpay(checkoutOrder)
      }
    } catch {
      await refresh()
      setNotice(order ? 'Payment checkout couldn’t load. Please try again.' : 'We couldn’t open checkout. Please try again.')
      finish()
    }
  }

  if (snapshot.state === 'confirmed' && snapshot.confirmation) return <ConfirmationDetails confirmation={snapshot.confirmation} />

  if (snapshot.state === 'uncertain' || snapshot.state === 'review' || snapshot.state === 'refunded') {
    const message = {
      uncertain: "We're checking your payment. Please don't pay again.",
      review: 'We received your payment. Please contact us with this reference.',
      refunded: 'This booking has been refunded.',
    }[snapshot.state]
    return (
      <section className="booking-panel" aria-live="polite">
        <h2>{message}</h2>
        {snapshot.reference && <p>Reference: <code>{snapshot.reference}</code></p>}
        {snapshot.state === 'uncertain' && pollComplete && <button className="text-button" type="button" onClick={checkStatus}>Check status</button>}
        {notice && <p className="notice">{notice}</p>}
        {snapshot.state !== 'uncertain' || pollComplete ? <p><a href={`mailto:${host.supportEmail}`}>{host.supportEmail}</a></p> : null}
      </section>
    )
  }

  if (!preview && availability !== 'open') return (
    <section className="booking-panel" aria-live="polite">
      <p className="event-price">{formatMoney(price.amount, price.currency)} <span>per person · One place</span></p>
      <h2>{blockedMessage[availability]}</h2>
      <a className="text-link" href="/#events">View upcoming events <span aria-hidden="true">↗</span></a>
      {notice && <p>{notice} <button className="text-button" type="button" onClick={checkStatus}>Check status</button></p>}
    </section>
  )

  const total = formatMoney(price.amount, price.currency)
  const retry = snapshot.state === 'failed' || snapshot.state === 'cancelled' || snapshot.state === 'held'
  const actionText = snapshot.state === 'failed' ? `Try again · ${total}` : retry ? `Resume payment · ${total}` : `Pay ${total}`

  return (
    <div className="booking-panel">
      <p className="event-price">{total} <span>per person · One place</span></p>
      <form className="booking-form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="guest-name">Name</label>
          <input disabled={preview} id="guest-name" ref={nameInput} name="name" autoComplete="name" required aria-invalid={!!errors.name} aria-describedby={errors.name ? 'name-error' : undefined} value={guest.name} onChange={e => setGuest({...guest, name: e.target.value})} />
          {errors.name && <p className="field-error" id="name-error" role="alert">{errors.name}</p>}
        </div>
        <div className="field">
          <label htmlFor="guest-email">Email</label>
          <input disabled={preview} id="guest-email" ref={emailInput} type="email" name="email" autoComplete="email" required aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error email-help' : 'email-help'} value={guest.email} onChange={e => setGuest({...guest, email: e.target.value})} />
          {errors.email && <p className="field-error" id="email-error" role="alert">{errors.email}</p>}
          <p id="email-help" className="email-help">{preview
            ? 'Preview only. No details are saved or payments taken.'
            : "We'll email your booking code here."}</p>
        </div>
        {(notice || issueForState(snapshot.state)) && <p className="notice" role="status">{notice || issueForState(snapshot.state)}</p>}
        <button className="pay-button" ref={payButton} type="submit" disabled={preview || !ready || busy || !!simulator}>{busy ? 'Opening payment…' : actionText}</button>
        {!ready && notice && <button className="text-button" type="button" onClick={checkStatus}>Check status</button>}
      </form>
      {simulator && <Simulator order={simulator} act={simulate} busy={busy} />}
    </div>
  )
}
