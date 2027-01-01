import { RefreshCw, Trash2, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export type AccountStatus = 'available' | 'assigned' | 'connected' | 'invalid'

export type Account = {
  id: string
  username: string
  status: AccountStatus
  profileId?: string
  error?: string
  browserLoggedInAt?: number
}

interface AccountsListProps {
  accounts: Account[]
  loading: boolean
  emptyTitle?: string
  emptyDescription?: string
  onSelect?: (account: Account) => void
  onDelete?: (account: Account) => void
}

export function StatusBadge({ account }: { account: Account }) {
  switch (account.status) {
    case 'available':
      return (
        <Badge
          variant="outline"
          className="border-status-success-border bg-status-success-soft text-[10px] tracking-[0.14em] text-status-success uppercase"
        >
          Available
        </Badge>
      )
    case 'assigned':
      return (
        <Badge
          variant="outline"
          className="border-status-info-border bg-status-info-soft text-[10px] tracking-[0.14em] text-status-info uppercase"
        >
          Manual login required
        </Badge>
      )
    case 'connected':
      return (
        <Badge
          variant="outline"
          className="border-status-success-border bg-status-success-soft text-[10px] tracking-[0.14em] text-status-success uppercase"
        >
          Connected
        </Badge>
      )
    case 'invalid':
      return (
        <Badge
          variant="outline"
          className="border-status-danger-border bg-status-danger-soft text-[10px] tracking-[0.14em] text-status-danger uppercase"
        >
          Invalid
        </Badge>
      )
  }
}

function DeleteButton({
  account,
  onDelete,
}: {
  account: Account
  onDelete: (account: Account) => void
}) {
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label={account.username ? 'Delete @' + account.username : 'Delete unreadable credential'}
      title="Delete account"
      className="size-8 text-subtle-copy hover:bg-status-danger-soft hover:text-status-danger"
      onClick={(event) => {
        event.stopPropagation()
        onDelete(account)
      }}
    >
      <Trash2 className="size-4" />
    </Button>
  )
}

function AccountName({
  account,
  onSelect,
}: {
  account: Account
  onSelect?: (account: Account) => void
}) {
  const name = account.username ? '@' + account.username : 'Unreadable credential'
  return onSelect ? (
    <button
      type="button"
      className="block max-w-full truncate hover:underline"
      onClick={(event) => {
        event.stopPropagation()
        onSelect(account)
      }}
    >
      {name}
    </button>
  ) : (
    name
  )
}

function accountDetail(account: Account): string | undefined {
  if (account.error) return account.error
  if (account.status === 'connected' && account.browserLoggedInAt)
    return 'Feed warmup starts the next day. Avatar setup starts on day 4'
  return undefined
}

function AccountMobileCard({
  account,
  onSelect,
  onDelete,
}: {
  account: Account
  onSelect?: (account: Account) => void
  onDelete?: (account: Account) => void
}) {
  const detail = accountDetail(account)

  return (
    <div
      onClick={onSelect ? () => onSelect(account) : undefined}
      className={`rounded-2xl border border-line bg-panel-strong p-4 hover:border-line-strong shadow-xs${onSelect ? ' cursor-pointer' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold text-ink">
            <AccountName account={account} onSelect={onSelect} />
          </h3>
        </div>
        <StatusBadge account={account} />
        {onDelete && <DeleteButton account={account} onDelete={onDelete} />}
      </div>
      {detail && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="text-[11px] font-semibold tracking-[0.18em] text-subtle-copy uppercase">
            Detail
          </div>
          <p
            className={`${account.error ? 'text-status-danger' : 'text-subtle-copy'} mt-1 line-clamp-2 text-xs`}
          >
            {detail}
          </p>
        </div>
      )}
    </div>
  )
}

function AccountDesktopRow({
  account,
  index,
  onSelect,
  onDelete,
}: {
  account: Account
  index: number
  onSelect?: (account: Account) => void
  onDelete?: (account: Account) => void
}) {
  const detail = accountDetail(account)

  return (
    <TableRow
      onClick={onSelect ? () => onSelect(account) : undefined}
      className={`group h-14 border-b border-line-soft hover:bg-panel-subtle${onSelect ? ' cursor-pointer' : ''}`}
    >
      <TableCell className="w-[80px] pl-4">
        <span className="font-mono text-sm text-subtle-copy">{index + 1}</span>
      </TableCell>
      <TableCell className="font-medium">
        <span className="truncate text-ink">
          <AccountName account={account} onSelect={onSelect} />
        </span>
      </TableCell>
      <TableCell>
        <StatusBadge account={account} />
      </TableCell>
      <TableCell className="pr-4">
        <div className="flex items-center justify-between gap-3">
          {detail ? (
            <span
              className={`${account.error ? 'text-status-danger' : 'text-subtle-copy'} block max-w-[280px] truncate text-xs`}
              title={detail}
            >
              {detail}
            </span>
          ) : (
            <span className="text-xs text-subtle-copy/50">-</span>
          )}
        </div>
      </TableCell>
      {onDelete && (
        <TableCell className="w-14 pr-4 text-right">
          <DeleteButton account={account} onDelete={onDelete} />
        </TableCell>
      )}
    </TableRow>
  )
}

export function AccountsList({
  accounts,
  loading,
  emptyTitle = 'No accounts',
  emptyDescription = 'Import credentials to get started.',
  onSelect,
  onDelete,
}: AccountsListProps) {
  const isMobile = useIsMobile()

  if (loading && accounts.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-12 text-center text-sm text-muted-foreground">
        <RefreshCw className="h-4 w-4 shrink-0" /> Loading accounts...
      </div>
    )
  }

  if (accounts.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
        <Users className="mb-4 h-10 w-10 text-subtle-copy" />
        <h3 className="text-lg font-medium text-ink">{emptyTitle}</h3>
        <p className="mt-1 text-sm text-subtle-copy">{emptyDescription}</p>
      </div>
    )
  }

  if (isMobile) {
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {accounts.map((account) => (
          <AccountMobileCard
            key={account.id}
            account={account}
            onSelect={onSelect}
            onDelete={onDelete}
          />
        ))}
      </div>
    )
  }

  return (
    <Table containerClassName="min-h-0 flex-1">
      <TableHeader sticky>
        <TableRow className="border-b border-line-soft bg-transparent hover:bg-transparent">
          <TableHead className="h-12 w-[80px] pl-4 font-medium text-muted-copy">No.</TableHead>
          <TableHead className="h-12 w-[250px] font-medium text-muted-copy">Account</TableHead>
          <TableHead className="h-12 w-[200px] font-medium text-muted-copy">Status</TableHead>
          <TableHead className="h-12 pr-4 font-medium text-muted-copy">Detail</TableHead>
          {onDelete && (
            <TableHead className="w-14">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {accounts.map((account, index) => (
          <AccountDesktopRow
            key={account.id}
            account={account}
            index={index}
            onSelect={onSelect}
            onDelete={onDelete}
          />
        ))}
      </TableBody>
    </Table>
  )
}
