import type {Metadata} from 'next'
import {host, labels} from '@/lib/host'
import '@fontsource/marcellus/latin-400.css'
import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import './globals.css'

const deploymentHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
const siteUrl = process.env.SITE_URL || process.env.APP_URL ||
  (deploymentHost ? `https://${deploymentHost}` : 'http://localhost:3000')

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {default: `${host.name} · ${labels.siteTitle}`, template: `%s · ${host.name}`},
  description: labels.siteDescription.replace('{name}', host.name),
}

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>
}
