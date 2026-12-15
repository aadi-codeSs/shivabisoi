import {host, labels} from '@/lib/host'

export function Policy({kind}: {kind: 'privacy' | 'cancellation'}) {
  return (
    <details className="policy">
      <summary>{labels[kind]}</summary>
      <p>{host.policies[kind]}</p>
    </details>
  )
}
