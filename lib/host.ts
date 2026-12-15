// Server entry point. Client components receive only validated labels and public
// fields, never this module or the full catalog with private venue information.
import content from '../site-content.json'
import {parseSiteContent} from './content'
import {parseEvents} from '../scripts/events'

const site = parseSiteContent(content)
export const {host, labels, confirmationEmail} = site
export const catalog = parseEvents(site.events)
