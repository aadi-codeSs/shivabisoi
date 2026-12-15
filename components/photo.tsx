'use client'

import {useState} from 'react'

type PhotoProps = {
  src: string
  alt: string
  width: number
  height: number
  className?: string
  priority?: boolean
  eager?: boolean
}

export function Photo({src, alt, width, height, className, priority = false, eager = false}: PhotoProps) {
  const [failedSource, setFailedSource] = useState<string>()

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
      fetchPriority={priority ? 'high' : undefined}
      loading={priority || eager ? 'eager' : 'lazy'}
      decoding="async"
      hidden={src === failedSource}
      onError={() => setFailedSource(src)}
    />
  )
}
