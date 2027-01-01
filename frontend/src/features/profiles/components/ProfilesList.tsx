import { maskProxyForDisplay } from '../../proxies/utils/maskProxy'
import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  MoreHorizontal,
  Play,
  Pause,
  Square,
  Pencil,
  Trash2,
  Monitor,
  Cpu,
  Globe,
  Link,
  MessageSquare,
  Info,
} from 'lucide-react'
import type { Profile } from '../types'
import { cn } from '@/lib/utils'
import { Link as RouterLink, useNavigate } from '@/lib/router'
import { IgLoginStatus } from './IgStateToggles'

interface ProfilesListProps {
  profiles: Profile[]
  loading: boolean
  onEdit: (profile: Profile) => void
  onDelete: (profile: Profile) => void
  onToggleStatus: (profile: Profile) => void
  onDetails: (profile: Profile) => void
  pendingProfileIds?: ReadonlySet<string>
  emptyTitle?: string
  emptyDescription?: string
}

interface ProfileActionsMenuProps {
  profile: Profile
  pending?: boolean
  onEdit: (profile: Profile) => void
  onDelete: (profile: Profile) => void
  onToggleStatus: (profile: Profile) => void
}

function getOsLabel(fingerprintOs?: string) {
  switch ((fingerprintOs ?? '').toLowerCase()) {
    case 'mac':
    case 'macos':
      return 'macOS'
    case 'windows':
    case 'win':
      return 'Windows'
    default:
      return fingerprintOs ? fingerprintOs : 'Windows'
  }
}

function getStatusMeta(profile: Profile) {
  if (profile.status === 'deleting' || profile.pendingRenameFrom) {
    return {
      label: profile.status === 'deleting' ? 'DELETING' : 'RENAMING',
      className: 'text-muted-copy',
    }
  }
  const label = profile.inUse ? 'ACTIVE' : String(profile.status ?? 'IDLE').toUpperCase()
  if (profile.paused) return { label: 'PAUSED', className: 'text-muted-copy' }

  if (profile.inUse) {
    return { label, className: 'text-status-success font-bold' }
  }
  if (label === 'ERROR' || label === 'FAILED') {
    return { label, className: 'text-status-danger font-bold' }
  }
  return { label, className: 'text-copy' }
}

function ProfileActionsMenu({
  profile,
  pending,
  onEdit,
  onDelete,
  onToggleStatus,
}: ProfileActionsMenuProps) {
  const navigate = useNavigate()
  const setPaused = useMutation(api.profiles.mutations.setPaused)
  const [pausing, setPausing] = useState(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="text-muted-copy hover:bg-panel-muted hover:text-ink"
        >
          <span className="sr-only">Open menu</span>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 panel-dropdown">
        <DropdownMenuLabel className="text-muted-copy">Actions</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => onToggleStatus(profile)}
          disabled={pending || profile.status === 'deleting' || Boolean(profile.pendingRenameFrom)}
          className="cursor-pointer hover:bg-panel-hover focus:bg-panel-hover"
        >
          {profile.inUse ? (
            <>
              <Square className="mr-2 h-4 w-4" /> Stop Browser
            </>
          ) : (
            <>
              <Play className="mr-2 h-4 w-4" /> Start Browser
            </>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={pausing || profile.status === 'deleting' || Boolean(profile.pendingRenameFrom)}
          onClick={async () => {
            setPausing(true)
            try {
              await setPaused({ profileId: profile.id as Id<'profiles'>, paused: !profile.paused })
            } catch (error) {
              toast.error(String(error))
            } finally {
              setPausing(false)
            }
          }}
          className="cursor-pointer hover:bg-panel-hover focus:bg-panel-hover"
        >
          {profile.paused ? <Play className="mr-2 h-4 w-4" /> : <Pause className="mr-2 h-4 w-4" />}
          {profile.paused ? 'Resume Profile' : 'Pause Profile'}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onEdit(profile)}
          disabled={profile.status === 'deleting' || Boolean(profile.pendingRenameFrom)}
          className="cursor-pointer hover:bg-panel-hover focus:bg-panel-hover"
        >
          <Pencil className="mr-2 h-4 w-4" /> Edit Configuration
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => navigate(`/resources?profileId=${encodeURIComponent(profile.id)}`)}
          className="cursor-pointer hover:bg-panel-hover focus:bg-panel-hover"
        >
          <Link className="mr-2 h-4 w-4" /> Connect IG credential
        </DropdownMenuItem>
        <DropdownMenuSeparator className="bg-panel-muted" />
        <DropdownMenuItem
          onClick={() => onDelete(profile)}
          className="cursor-pointer text-status-danger hover:bg-status-danger-soft focus:bg-status-danger-soft focus:text-status-danger"
        >
          <Trash2 className="mr-2 h-4 w-4" /> Delete Profile
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ModelLabel({ profile }: { profile: Profile }) {
  return profile.modelId ? <RouterLink className="text-xs text-muted-copy hover:underline" to={'/models/' + profile.modelId}>
    {profile.modelName ?? 'Model'}
  </RouterLink> : <span className="text-xs text-subtle-copy">Unassigned</span>
}

function ProfileMobileCard({
  profile,
  pendingProfileIds,
  onEdit,
  onDelete,
  onToggleStatus,
  onDetails,
}: {
  profile: Profile
} & Omit<ProfilesListProps, 'profiles' | 'loading' | 'emptyTitle' | 'emptyDescription'>) {
  const osLabel = getOsLabel(profile.fingerprintOs)
  const statusMeta = getStatusMeta(profile)

  return (
    <div
      className={cn(
        'bg-panel-strong rounded-2xl border p-4 shadow-xs',
        'border-line hover:border-line-strong',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold text-ink">{profile.name}</h3>
          <ModelLabel profile={profile} />
        </div>
        <div className="flex items-center gap-2" onClick={(event) => event.stopPropagation()}>
          <ProfileDetailsButton profile={profile} onDetails={onDetails} />
          <UnreadChatsBadge profile={profile} />
          <IgLoginStatus profile={profile} />
          <ProfileActionsMenu
            profile={profile}
            pending={pendingProfileIds?.has(profile.id)}
            onEdit={onEdit}

            onDelete={onDelete}
            onToggleStatus={onToggleStatus}
          />
        </div>
      </div>

      <MobileCardTags profile={profile} osLabel={osLabel} />

      <MobileCardFooter profile={profile} pending={pendingProfileIds?.has(profile.id)} statusMeta={statusMeta} onToggleStatus={onToggleStatus} />
    </div>
  )
}

function MobileCardTags({ profile, osLabel }: { profile: Profile; osLabel: string }) {
  return (
    <div className="mt-4 space-y-3 text-xs text-muted-copy">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-md border border-line bg-panel-muted px-2 py-1 text-ink">
          <Cpu className="h-3.5 w-3.5" />
          {osLabel}
        </div>
      </div>

      <div className="flex items-start gap-2">
        <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-subtle-copy" />
        <span className="truncate text-copy">
          {profile.proxy ? maskProxyForDisplay(profile.proxy ?? '') : 'Direct connection'}
        </span>
      </div>
    </div>
  )
}

function MobileCardFooter({
  profile,
  pending,
  statusMeta,
  onToggleStatus,
}: {
  profile: Profile
  pending?: boolean
  statusMeta: { label: string; className: string }
  onToggleStatus: (profile: Profile) => void
}) {
  return (
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
      <div className="min-w-0">
        <div className="text-[11px] font-semibold tracking-[0.18em] text-subtle-copy uppercase">
          Status
        </div>
        <div className={cn('mt-1 text-xs', statusMeta.className)}>{statusMeta.label}</div>
      </div>

      <div className="flex items-center gap-2" onClick={(event) => event.stopPropagation()}>
        <Button
          className={cn(
            'font-semibold tracking-[0.14em]',
            profile.inUse
              ? 'border-status-danger-border bg-status-danger-soft text-status-danger hover:bg-status-danger hover:text-inverse border'
              : 'border-status-success-border bg-status-success-soft text-status-success hover:bg-status-success hover:text-inverse border',
          )}
          onClick={() => onToggleStatus(profile)}
          disabled={pending || profile.status === 'deleting' || Boolean(profile.pendingRenameFrom)}
          aria-busy={pending}
        >
          {profile.inUse ? (
            <Square className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 fill-current" />
          )}
          {profile.inUse ? 'STOP' : 'START'}
        </Button>
      </div>
    </div>
  )
}

function ProfileDesktopRow({
  profile,
  pendingProfileIds,
  onEdit,
  onDelete,
  onToggleStatus,
  onDetails,
}: {
  profile: Profile
} & Omit<ProfilesListProps, 'profiles' | 'loading' | 'emptyTitle' | 'emptyDescription'>) {
  return (
    <TableRow className={cn('group border-line-soft h-14 border-b hover:bg-panel-subtle')}>
      <TableCell className="pl-4 font-medium">
        <div className="flex flex-col gap-0.5">
          <span className="truncate text-ink">{profile.name}</span>
          <ModelLabel profile={profile} />
        </div>
      </TableCell>
      <TableCell>
        <DesktopStatusBadge profile={profile} />
      </TableCell>
      <TableCell>
        <DesktopConfigBadges profile={profile} />
      </TableCell>
      <TableCell>
        <DesktopProxyCell profile={profile} />
      </TableCell>
      <TableCell className="pr-4 text-right">
        <div className="flex items-center justify-end gap-2">
          <ProfileDetailsButton profile={profile} onDetails={onDetails} />
          <UnreadChatsBadge profile={profile} />
          <IgLoginStatus profile={profile} />
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100">
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-copy hover:bg-panel-muted hover:text-ink"
              onClick={(e) => {
                e.stopPropagation()
                onToggleStatus(profile)
              }}
              disabled={pendingProfileIds?.has(profile.id) || profile.status === 'deleting' || Boolean(profile.pendingRenameFrom)}
              aria-busy={pendingProfileIds?.has(profile.id)}
              title={profile.inUse ? 'Stop Browser' : 'Start Browser'}
            >
              {profile.inUse ? (
                <Square className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
            </Button>
            <div onClick={(e) => e.stopPropagation()}>
              <ProfileActionsMenu
                profile={profile}
                pending={pendingProfileIds?.has(profile.id)}
                onEdit={onEdit}

                onDelete={onDelete}
                onToggleStatus={onToggleStatus}
              />
            </div>
          </div>
        </div>
      </TableCell>
    </TableRow>
  )
}

function ProfileDetailsButton({ profile, onDetails }: { profile: Profile; onDetails: (profile: Profile) => void }) {
  const attention = profile.attention === 'error' ? ' — Error'
    : profile.attention === 'review' ? ' — Action needs review' : ''
  return <Button variant="ghost" size="icon" title={`Profile details${attention}`} aria-label={`View ${profile.name} details${attention}`}
    className={cn('hover:bg-panel-muted', profile.attention === 'error'
      ? 'text-status-danger hover:text-status-danger'
      : profile.attention === 'review' ? 'text-status-warning hover:text-status-warning'
        : 'text-muted-copy hover:text-ink')} onClick={() => onDetails(profile)}>
    <Info className="h-4 w-4" />
  </Button>
}

function UnreadChatsBadge({ profile }: { profile: Profile }) {
  const checked = profile.unreadChatsCheckedAt
  const label = profile.unreadChatCount === undefined ? 'Unread chats not checked yet' : `${profile.unreadChatCount} unread chats`
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs tabular-nums',
      profile.unreadChatCount ? 'text-status-success' : 'text-muted-copy')}
      aria-label={label} title={`${label}${checked === undefined ? '' : ` · Checked ${new Date(checked).toLocaleString()}`}`}>
      <MessageSquare className="h-4 w-4" aria-hidden="true" />
      {profile.unreadChatCount ?? '—'}
    </span>
  )
}

function DesktopStatusBadge({ profile }: { profile: Profile }) {
  return (
    <div className="flex items-center gap-2">
      <div
        className={cn(
          'flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
          profile.inUse && !profile.paused
            ? 'status-glow-success bg-status-success-soft text-status-success border-status-success-border'
            : 'bg-panel-muted text-copy border-line',
        )}
      >
        <span
          className={cn(
            'flex h-1.5 w-1.5 rounded-full',
            profile.inUse && !profile.paused ? 'status-dot-success-tight' : 'bg-subtle-copy',
          )}
        />
        {profile.status === 'deleting'
          ? 'Deleting'
          : profile.pendingRenameFrom
            ? 'Renaming'
            : profile.paused
              ? 'Paused'
              : profile.inUse
                ? 'Active'
                : 'Idle'}
      </div>
    </div>
  )
}

function DesktopConfigBadges({ profile }: { profile: Profile }) {
  return (
    <div className="flex items-center gap-2 text-xs text-subtle-copy">
      <div className="flex items-center gap-1 rounded-sm border border-line bg-panel-muted px-1.5 py-0.5 text-copy">
        <Cpu className="h-3 w-3" />
        {getOsLabel(profile.fingerprintOs)}
      </div>
    </div>
  )
}

function DesktopProxyCell({ profile }: { profile: Profile }) {
  if (!profile.proxy) {
    return <span className="text-xs text-subtle-copy/50">-</span>
  }
  return (
    <div
      className="flex max-w-[200px] items-center gap-1.5 text-xs text-muted-copy"
      title={maskProxyForDisplay(profile.proxy ?? '')}
    >
      <Globe className="h-3 w-3 shrink-0" />
      <span className="truncate font-mono">{maskProxyForDisplay(profile.proxy ?? '')}</span>
    </div>
  )
}

export function ProfilesList({
  profiles,
  loading,
  onEdit,
  onDelete,
  onToggleStatus,
  onDetails,
  pendingProfileIds,
  emptyTitle = 'No profiles',
  emptyDescription = 'Create a new profile to get started.',
}: ProfilesListProps) {
  const isMobile = useIsMobile()

  if (loading && profiles.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-12 text-center text-sm text-muted-foreground">
        Loading profiles...
      </div>
    )
  }

  if (profiles.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
        <Monitor className="mb-4 h-10 w-10 text-muted-foreground/50" />
        <h3 className="text-lg font-medium">{emptyTitle}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{emptyDescription}</p>
      </div>
    )
  }

  const actionProps = { onEdit, onDelete, onToggleStatus, onDetails, pendingProfileIds }

  if (isMobile) {
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {profiles.map((profile) => (
          <ProfileMobileCard key={profile.id} profile={profile} {...actionProps} />
        ))}
      </div>
    )
  }

  return (
    <Table containerClassName="min-h-0 flex-1">
      <TableHeader sticky>
        <TableRow className="border-b border-line-soft bg-transparent hover:bg-transparent">
          <TableHead className="h-12 w-[300px] pl-4 font-medium text-muted-copy">Name</TableHead>
          <TableHead className="h-12 w-[120px] font-medium text-muted-copy">Status</TableHead>
          <TableHead className="h-12 w-[180px] font-medium text-muted-copy">Config</TableHead>
          <TableHead className="h-12 font-medium text-muted-copy">Proxy</TableHead>
          <TableHead className="h-12 w-[180px] pr-4 text-right font-medium text-muted-copy">
            Actions
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {profiles.map((profile) => (
          <ProfileDesktopRow key={profile.id} profile={profile} {...actionProps} />
        ))}
      </TableBody>
    </Table>
  )
}
