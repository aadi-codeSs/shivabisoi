type Photo = {src: string; alt: string}
type Characteristic = {title: string; description: string}

type HostContent = {
  name: string
  wordmark: string
  headline: [string, string]
  photos: [Photo, Photo, Photo, Photo, Photo]
  portrait: Photo
  statement: [string, string]
  bio: string
  extendedBio?: string
  characteristics: [Characteristic, Characteristic, Characteristic, Characteristic]
  supportEmail: string
  socials: {label: string; url: string}[]
  policies: {privacy: string; cancellation: string}
}

const hostName = 'Shiva.'

// The biography, support address and policies are demo copy pending approval.
export const host: HostContent = {
  name: hostName,
  wordmark: hostName,
  headline: ['COME', 'TOGETHER.'],
  photos: [
    {src: '/images/hero-1.webp', alt: ''},
    {src: '/images/hero-2.webp', alt: ''},
    {src: '/images/hero-3.webp', alt: ''},
    {src: '/images/hero-4.webp', alt: ''},
    {src: '/images/hero-5.webp', alt: ''},
  ],
  portrait: {src: '/images/portrait.webp', alt: `Portrait of event host ${hostName}`},
  statement: ['GOOD THINGS', 'HAPPEN IN PERSON.'],
  bio: 'I’m Shiva. I host small gatherings in Mumbai. I started them because some of my favourite evenings began with a song, a shared meal, or a conversation with someone I’d just met. I put a little structure around each gathering, then leave plenty of room for what happens in person.',
  characteristics: [
    {title: 'Small groups', description: 'There’s time to speak to everyone, not just the people you arrived with.'},
    {title: 'An easy first hello', description: 'A shared activity gives you something to talk about right away.'},
    {title: 'Time to linger', description: 'There’s room between the planned moments to follow a good conversation.'},
    {title: 'A welcome for one', description: 'Come on your own or with someone; no introductions are required.'},
  ],
  supportEmail: 'hello@shiva.example',
  socials: [],
  policies: {
    privacy: 'We use your name and email to manage your booking and send your confirmation. The payment provider handles payment details; we don’t receive your card number. Email the host for a copy of your information or to ask us to delete it.',
    cancellation: 'These listings are for demonstration only. No real payment is taken. Contact the host with questions about a test booking.',
  },
}
