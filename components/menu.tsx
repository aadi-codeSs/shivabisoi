'use client'

import {useEffect, useRef, useState} from 'react'

type MenuProps = {menu: string; navigation: string; links: Record<string, string>}

export function Menu({menu, navigation, links}: MenuProps) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }

    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }

    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div className="menu" ref={container}>
      <button ref={toggle} className="menu-toggle" type="button" aria-expanded={open} aria-controls="site-navigation" onClick={() => setOpen(!open)}>
        {menu}
      </button>
      <nav id="site-navigation" aria-label={navigation} hidden={!open}>
        {Object.entries(links).map(([id, label]) => (
          <a key={id} href={`/#${id}`} onClick={() => {
            setOpen(false)
            document.getElementById(id)?.focus({preventScroll: true})
          }}>{label}</a>
        ))}
      </nav>
    </div>
  )
}
