'use client'

import {useState} from 'react'

export function MoreBiography({content, more, less}: {content: string; more: string; less: string}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p id="host-bio-more" hidden={!open}>{content}</p>
      <button type="button" className="text-button" aria-expanded={open} aria-controls="host-bio-more" onClick={() => setOpen(!open)}>
        {open ? less : more}
      </button>
    </>
  )
}
