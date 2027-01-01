import { lazy, Suspense } from 'react'
import { Link, useLocation } from '@/lib/router'
import { cn } from '@/lib/utils'

const Accounts = lazy(() =>
  import('./ig-accounts/IgAccountsPage').then((m) => ({ default: m.IgAccountsPage })),
)
const Proxies = lazy(() =>
  import('./proxies/ProxiesPage').then((m) => ({ default: m.ProxiesPage })),
)

export default function ResourcesPage() {
  const proxies = useLocation().pathname.startsWith('/resources/proxies')
  return (
    <div className="flex h-full flex-col">
      <nav aria-label="Resources" className="flex gap-6 border-b border-line-soft px-6">
        {['Instagram accounts', 'Proxies'].map((title, index) => (
          <Link
            key={title}
            to={index ? '/resources/proxies' : '/resources'}
            className={cn(
              'border-b-2 py-3 text-sm font-medium',
              proxies === Boolean(index)
                ? 'border-ink text-ink'
                : 'border-transparent text-muted-copy hover:text-ink',
            )}
          >
            {title}
          </Link>
        ))}
      </nav>
      <div className="min-h-0 flex-1">
        <Suspense fallback={null}>{proxies ? <Proxies /> : <Accounts />}</Suspense>
      </div>
    </div>
  )
}
