'use client'

import Lenis from 'lenis'
import {useEffect, useRef, type ReactNode} from 'react'

function smoothWheel() {
  const lenis = new Lenis({autoRaf: true, lerp: 0.115, syncTouch: false})

  // End wheel momentum before the browser handles anchors, history or keyboard scrolling.
  function interrupt() {
    if (lenis.isScrolling === 'smooth') lenis.scrollTo(window.scrollY, {immediate: true})
  }

  window.addEventListener('click', interrupt, true)
  window.addEventListener('keydown', interrupt)
  window.addEventListener('popstate', interrupt)
  return () => {
    window.removeEventListener('click', interrupt, true)
    window.removeEventListener('keydown', interrupt)
    window.removeEventListener('popstate', interrupt)
    lenis.destroy()
  }
}

function revealEntries(home: HTMLElement) {
  const active = new Set<Animation>()
  const observer = new IntersectionObserver(entries => {
    let stagger = 0
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const item = entry.target
      observer.unobserve(item)
      if (item.matches(':focus-within')) continue
      const animation = item.animate(
        [{opacity: 0, transform: 'translateY(24px)'}, {opacity: 1, transform: 'none'}],
        {duration: 620, delay: 65 * stagger++, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'backwards'},
      )
      active.add(animation)
      animation.onfinish = () => active.delete(animation)
    }
  })
  home.querySelectorAll('.characteristic, .event-list article').forEach(item => observer.observe(item))
  return () => {
    observer.disconnect()
    active.forEach(animation => animation.cancel())
  }
}

function followScroll(home: HTMLElement) {
  const opening = home.querySelector<HTMLElement>('.opening')!
  const track = home.querySelector<HTMLElement>('.portrait-track')!
  const composition = track.querySelector<HTMLElement>('.about-composition')!
  let frame = 0

  function update() {
    frame = 0
    const {top, height} = track.getBoundingClientRect()
    const distance = Math.max(1, height - composition.offsetHeight)
    const progress = Math.max(0, Math.min(1, -top / distance))
    const drift = Math.max(0, Math.min(1, window.scrollY / opening.offsetHeight))
    opening.style.setProperty('--drift', String(drift))
    track.style.setProperty('--portrait-progress', String(progress))
  }

  function scheduleUpdate() {
    if (!frame) frame = requestAnimationFrame(update)
  }
  update()
  window.addEventListener('scroll', scheduleUpdate, {passive: true})
  window.addEventListener('resize', scheduleUpdate)
  window.addEventListener('pageshow', scheduleUpdate)
  return () => {
    window.removeEventListener('scroll', scheduleUpdate)
    window.removeEventListener('resize', scheduleUpdate)
    window.removeEventListener('pageshow', scheduleUpdate)
    cancelAnimationFrame(frame)
    opening.style.removeProperty('--drift')
    track.style.removeProperty('--portrait-progress')
  }
}

export function HomeMotion({children}: {children: ReactNode}) {
  const root = useRef<HTMLElement>(null)

  useEffect(() => {
    const home = root.current!
    const motion = matchMedia('(prefers-reduced-motion: no-preference)')
    const wheel = matchMedia('(prefers-reduced-motion: no-preference) and (pointer: fine)')
    let stopWheel: (() => void) | undefined
    let stopScroll: (() => void) | undefined
    let stopReveals: (() => void) | undefined

    function configureWheel() {
      stopWheel?.()
      stopWheel = wheel.matches ? smoothWheel() : undefined
    }
    function configureMotion() {
      stopScroll?.()
      stopReveals?.()
      stopScroll = motion.matches ? followScroll(home) : undefined
      stopReveals = motion.matches ? revealEntries(home) : undefined
    }
    configureWheel()
    configureMotion()
    wheel.addEventListener('change', configureWheel)
    motion.addEventListener('change', configureMotion)
    return () => {
      wheel.removeEventListener('change', configureWheel)
      motion.removeEventListener('change', configureMotion)
      stopWheel?.()
      stopScroll?.()
      stopReveals?.()
    }
  }, [])

  return <main className="home" ref={root}>{children}</main>
}
