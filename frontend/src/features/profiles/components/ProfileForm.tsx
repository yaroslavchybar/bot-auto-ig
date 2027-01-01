import { useMemo, useState } from 'react'
import { Check, ChevronDown, Globe, ListFilter, Shield } from 'lucide-react'
import { useProxyPage } from '../../proxies/hooks/useProxyPage'
import { proxyUsageKey } from '../../proxies/utils/proxyUsage'
import { useCursorPage, useDebouncedSearch } from '@/hooks/use-cursor-page'
import { TablePagination } from '@/components/shared/TablePagination'
import { DEFAULT_PAGE_SIZE } from '../../../../../server/shared/pagination'
import type { ProfileEditValues } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { normalizeCookiesJsonForForm } from '../utils/cookieJson'
import { normalizeProxy } from '../../../../../server/shared/proxy'
import { maskProxyForDisplay, stripScheme } from '../../proxies/utils/maskProxy'
import { formatProxyForInput } from '../../proxies/utils/formatProxyForInput'

interface ProfileFormProps {
  initialData: ProfileEditValues
  saving: boolean
  onSave: (data: ProfileEditValues) => void
  onCancel: () => void
}

function SavedProxyPicker({
  saving,
  currentKey,
  onSelect,
}: {
  saving: boolean
  currentKey: string | null
  onSelect: (proxy: string, protocol: string) => void
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const search = useDebouncedSearch(searchQuery)
  const position = useCursorPage(search)
  const data = useProxyPage({ search, cursor: position.cursor, pageSize: DEFAULT_PAGE_SIZE })

  return (
    <div id="saved-proxies" className="overflow-hidden rounded-lg border border-line">
      <Input
        type="search"
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        placeholder="Search saved proxies"
        aria-label="Search saved proxies"
        disabled={saving}
        className="rounded-none border-0 border-b focus-visible:ring-inset"
      />
      <div className="max-h-36 overflow-y-auto p-1">
        {!data?.page.length && (
          <p className="px-2 py-3 text-center text-xs text-muted-copy">
            {!data ? 'Loading…' : search ? 'No matching proxies' : 'No saved proxies'}
          </p>
        )}
        {data?.page.map((p) => {
          const limit = p.maxProfiles ?? 3
          const used = p.usage.count
          const selected = currentKey !== null && currentKey === proxyUsageKey(p.proxy, p.proxyType)
          const full = used >= limit && !selected
          return (
            <button
              type="button"
              key={p._id}
              disabled={saving || full}
              onClick={() => onSelect(p.proxy, p.proxyType)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-panel-hover focus-visible:bg-panel-hover disabled:opacity-50"
            >
              <span className="truncate font-medium text-ink">{p.name}</span>
              {selected && (
                <Check aria-label="Selected" className="size-3.5 shrink-0 text-status-success" />
              )}
              <span className="ml-auto shrink-0 text-muted-copy tabular-nums">
                {p.proxyType.toUpperCase()} · {used}/{limit}
                {full && ' · Full'}
              </span>
            </button>
          )
        })}
      </div>
      {(position.hasPrevious || (data && !data.isDone)) && (
        <TablePagination
          {...position}
          loading={data === undefined || saving}
          hasNext={Boolean(data && !data.isDone)}
          next={() => {
            if (data && !data.isDone) position.next(data.continueCursor)
          }}
        />
      )}
    </div>
  )
}

function ProxyFields({
  draft,
  saving,
  update,
}: {
  draft: ProfileEditValues
  saving: boolean
  update: (fields: Partial<ProfileEditValues>) => void
}) {
  const [editingAddress, setEditingAddress] = useState(false)
  const [showSaved, setShowSaved] = useState(false)
  const selectProxy = (proxy: string, proxyType: string) => {
    update({ proxy: formatProxyForInput(proxy, proxyType), proxyType })
    setShowSaved(false)
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between">
        <Label htmlFor="proxy" className="text-xs text-muted-copy">
          Proxy address
        </Label>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded py-1 text-xs font-medium text-copy hover:text-ink"
          aria-expanded={showSaved}
          aria-controls={showSaved ? 'saved-proxies' : undefined}
          onClick={() => setShowSaved(!showSaved)}
          disabled={saving}
        >
          <ListFilter className="size-3.5" />
          {showSaved ? 'Hide saved proxies' : 'Saved proxies'}
        </button>
      </div>
      {showSaved && (
        <SavedProxyPicker
          saving={saving}
          currentKey={proxyUsageKey(draft.proxy, draft.proxyType)}
          onSelect={selectProxy}
        />
      )}
      <div className="flex min-w-0">
        <Select
          value={draft.proxyType || 'http'}
          onValueChange={(proxyType) =>
            update({ proxyType, proxy: stripScheme(draft.proxy ?? '') })
          }
          disabled={saving}
        >
          <SelectTrigger
            aria-label="Proxy protocol"
            className="w-24 shrink-0 rounded-r-none border-r-0 bg-panel-muted"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="panel-dropdown">
            <SelectItem value="http">HTTP</SelectItem>
            <SelectItem value="https">HTTPS</SelectItem>
            <SelectItem value="socks5">SOCKS5</SelectItem>
          </SelectContent>
        </Select>
        <Input
          id="proxy"
          value={editingAddress ? (draft.proxy ?? '') : maskProxyForDisplay(draft.proxy ?? '')}
          onFocus={() => setEditingAddress(true)}
          onChange={(e) => update({ proxy: e.target.value })}
          disabled={saving}
          placeholder="host:port:user:pass"
          autoComplete="off"
          spellCheck={false}
          onBlur={() => {
            setEditingAddress(false)
            try {
              const { proxy, proxyType } = normalizeProxy(draft.proxy, draft.proxyType)
              if (proxy) update({ proxy: formatProxyForInput(proxy, proxyType), proxyType })
            } catch {}
          }}
          className="min-w-0 rounded-l-none font-mono text-xs md:text-xs"
        />
      </div>
    </div>
  )
}

function CookiesField({
  value,
  initialValue,
  saving,
  onChange,
  invalid,
  open,
  onToggle,
}: {
  value: string
  initialValue: string
  saving: boolean
  onChange: (value: string) => void
  invalid: boolean
  open: boolean
  onToggle: () => void
}) {
  const changed = value !== initialValue
  const empty = /^\s*(?:\[\s*\])?\s*$/.test(value)
  const status = changed ? (empty ? 'Will clear' : 'Edited') : value ? 'Saved' : 'Empty'

  return (
    <div className="border-t border-line-soft">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? 'cookie-editor' : undefined}
        onClick={onToggle}
        className="group flex w-full items-center gap-2 rounded-md py-4 text-sm font-medium text-ink"
      >
        <Shield className="size-4 text-muted-copy" />
        Browser cookies
        <span
          className={cn(
            'ml-auto rounded-md bg-panel-muted px-2 py-0.5 text-xs font-normal text-muted-copy',
            changed && 'bg-status-warning-soft text-status-warning',
            !changed && value && 'bg-status-success-soft text-status-success',
          )}
        >
          {status}
        </span>
        <ChevronDown
          className={cn('size-4 text-muted-copy group-hover:text-ink', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div id="cookie-editor" className="grid gap-2 pb-4">
          <Textarea
            aria-label="Browser cookies"
            aria-invalid={invalid}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={saving}
            placeholder="Paste cookies here"
            className="h-40 resize-y rounded-lg font-mono text-xs leading-5 md:text-xs"
          />
          <div className="flex items-center justify-between gap-2 text-xs text-muted-copy">
            <span>JSON, Netscape cookies.txt or name=value pairs</span>
            {changed && (
              <button
                type="button"
                className="font-medium text-copy hover:text-ink"
                disabled={saving}
                onClick={() => onChange(initialValue)}
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function ProfileForm({ initialData, saving, onSave, onCancel }: ProfileFormProps) {
  const initialCookies = useMemo(() => {
    const raw = initialData.cookiesJson ?? ''
    return normalizeCookiesJsonForForm(raw).normalized ?? raw
  }, [initialData.cookiesJson])
  const [draft, setDraft] = useState<ProfileEditValues>(() => ({
    name: initialData.name,
    proxyType: initialData.proxyType || 'http',
    fingerprintOs: initialData.fingerprintOs || 'windows',
    cookiesJson: initialCookies,
    proxy: formatProxyForInput(initialData.proxy, initialData.proxyType),
  }))
  const [cookiesOpen, setCookiesOpen] = useState(false)
  const [proxyEnabled, setProxyEnabled] = useState(Boolean(initialData.proxy))
  const [error, setError] = useState<{
    field: 'name' | 'proxy' | 'cookiesJson'
    message: string
  } | null>(null)

  const update = (fields: Partial<ProfileEditValues>) => {
    setDraft((prev) => ({ ...prev, ...fields }))
    if (error && error.field in fields) setError(null)
  }

  const handleSave = () => {
    const name = draft.name.trim()
    if (!name) {
      setError({ field: 'name', message: 'Name is required' })
      return
    }
    const cookies = normalizeCookiesJsonForForm(draft.cookiesJson ?? '')
    if (cookies.error) {
      setCookiesOpen(true)
      setError({ field: 'cookiesJson', message: cookies.error })
      return
    }
    let connection = { proxy: '', proxyType: '' }
    if (proxyEnabled) {
      try {
        connection = normalizeProxy(draft.proxy, draft.proxyType)
        if (!connection.proxy) {
          setError({ field: 'proxy', message: 'Proxy is required' })
          return
        }
      } catch {
        setError({ field: 'proxy', message: 'Invalid proxy URL or protocol' })
        return
      }
    }
    setError(null)
    onSave({ ...draft, name, ...connection, cookiesJson: cookies.normalized || undefined })
  }

  return (
    <>
      <div className="min-h-0 overflow-y-auto px-5">
        <div className="grid gap-3 py-5 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="profile-name" className="text-xs text-muted-copy">
              Profile name
            </Label>
            <Input
              id="profile-name"
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
              disabled={saving}
              aria-invalid={error?.field === 'name'}
              className="font-medium"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="profile-os" className="text-xs text-muted-copy">
              Operating system
            </Label>
            <Select
              value={draft.fingerprintOs}
              onValueChange={(fingerprintOs) => update({ fingerprintOs })}
              disabled={saving}
            >
              <SelectTrigger id="profile-os">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="panel-dropdown">
                <SelectItem value="windows">Windows</SelectItem>
                <SelectItem value="macos">macOS</SelectItem>
                <SelectItem value="linux">Linux</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid gap-2 border-t border-line-soft py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-ink">
              <Globe className="size-4 text-muted-copy" /> Connection
            </span>
            <div
              role="radiogroup"
              aria-label="Connection"
              className="flex rounded-lg bg-panel-muted p-0.5"
            >
              {['Direct', 'Proxy'].map((label) => (
                <label key={label} className="cursor-pointer">
                  <input
                    type="radio"
                    name="connection"
                    className="peer sr-only"
                    checked={proxyEnabled === (label === 'Proxy')}
                    disabled={saving}
                    onChange={() => {
                      setProxyEnabled(label === 'Proxy')
                      if (error?.field === 'proxy') setError(null)
                    }}
                  />
                  <span className="block rounded-md px-3 py-1.5 text-xs font-medium text-muted-copy peer-checked:bg-panel peer-checked:text-ink peer-checked:shadow-xs peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </div>
          {proxyEnabled && <ProxyFields draft={draft} saving={saving} update={update} />}
        </div>
        <CookiesField
          initialValue={initialCookies}
          value={draft.cookiesJson ?? ''}
          onChange={(cookiesJson) => update({ cookiesJson })}
          saving={saving}
          invalid={error?.field === 'cookiesJson'}
          open={cookiesOpen}
          onToggle={() => setCookiesOpen(!cookiesOpen)}
        />
      </div>
      <div className="shrink-0 border-t border-line bg-panel-subtle px-5 py-3">
        {error && (
          <p role="alert" className="mb-2 text-sm wrap-anywhere text-status-danger">
            {error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </div>
    </>
  )
}
