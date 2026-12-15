import {host} from '@/lib/host'

export function Policy({kind}: {kind: 'privacy' | 'cancellation'}) {
  return (
    <details className="policy">
      <summary>{kind === 'privacy' ? 'Privacy' : 'Cancellation terms'}</summary>
      <p>{host.policies[kind]}</p>
    </details>
  )
}
