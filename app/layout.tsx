import type {Metadata} from 'next'
import {host} from '@/lib/host'
import '@fontsource/marcellus/latin-400.css'
import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import './globals.css'

const deploymentHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
const siteUrl = process.env.SITE_URL || process.env.APP_URL ||
  (deploymentHost ? `https://${deploymentHost}` : 'http://localhost:3000')

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {default: `${host.name} · Gatherings in Mumbai`, template: `%s · ${host.name}`},
  description: `Find an event and book a place at a small gathering in Mumbai hosted by ${host.name}`,
}

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>
}
