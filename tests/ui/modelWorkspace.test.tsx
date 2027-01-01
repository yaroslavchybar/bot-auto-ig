import { act } from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { ModelOverview } from '@/features/models/components/ModelOverview'
import { ModelProfilesPanel } from '@/features/models/components/ModelProfilesPanel'
import { describe as describeMember, summarize } from '@/features/models/hooks/useFleet'
import { ModelContentProvider } from '@/features/models/hooks/useModelContent'
import { defaultRoutine } from '../../convex/routinePolicy'
import type { Id } from '../../convex/_generated/dataModel'
import { mount } from './mount'

const { mutate, request } = vi.hoisted(() => ({ mutate: vi.fn(), request: vi.fn() }))
vi.mock('convex/react', () => ({ useMutation: () => mutate, useQuery: () => [] }))
vi.mock('@/lib/api', () => ({ apiFetch: request }))
let view: ReturnType<typeof mount> | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
  vi.clearAllMocks()
})
const now = Date.UTC(2026, 11, 3)
const model = { id: 'team' as Id<'models'>, name: 'Team' }
const automation = {
  _id: 'routine' as Id<'automations'>,
  _creationTime: 1,
  name: 'Team',
  createdAt: 1,
  updatedAt: 1,
  status: 'running' as const,
  isActive: true,
  routine: defaultRoutine,
}
const props = { model, models: [model], now, loading: false }
const profile = {
  id: 'p1' as Id<'profiles'>,
  name: 'Ada',
  modelId: model.id,
  day: 2,
  paused: false,
  loggedIn: true,
  status: 'idle',
  changing: false,
  hasAccount: true,
  avatarDone: false,
  inUse: false,
  posts: 0,
  postTarget: 9,
  lastPost: undefined,
  loggedInAt: undefined,
  startedAt: undefined,
  issue: undefined,
  budgetDate: undefined,
  nextRunAt: 0,
}

test('empty overview shows zero counts without creation forms or account lookups', async () => {
  request.mockResolvedValue([])
  view = mount()
  await view.render(
    <ModelContentProvider>
      <ModelOverview {...props} group={summarize([], automation, '2026-12-03')} />
    </ModelContentProvider>,
  )
  const stats = view.container.querySelector('[aria-label="Model statistics"]')!
  const cards = [...stats.querySelectorAll('a')]
  expect(cards.map((card) => card.querySelector('div')?.textContent)).toEqual([
    'Profiles',
    'Published posts',
    'Post images',
    'Avatars',
  ])
  expect(cards.map((card) => card.querySelector('p')?.textContent)).toEqual(['0', '0', '0', '0'])
  expect(view.container.querySelector('form, input[type=file]')).toBeNull()
  expect(view.container.textContent).not.toMatch(
    /Assign existing|Create profiles|Upload|Upcoming sessions|Low ·/,
  )
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('/api/ig-accounts/models/team/content', expect.anything())
})

test('overview counts publications and remaining copies by content type', async () => {
  request.mockResolvedValue([
    { kind: 'posts', variantCount: 50, usedCount: 19 },
    { kind: 'posts', variantCount: 50, usedCount: 50 },
    { kind: 'avatars', variantCount: 1, usedCount: 1 },
  ])
  const member = describeMember({ ...profile, posts: 3, lastPost: '2026-12-03' }, automation, now)
  view = mount()
  await view.render(
    <ModelContentProvider>
      <ModelOverview {...props} group={summarize([member], automation, '2026-12-03')} />
    </ModelContentProvider>,
  )
  const cards = [...view.container.querySelectorAll('[aria-label="Model statistics"] a')]
  expect(cards.map((card) => card.querySelector('p')?.textContent)).toEqual(['1', '3', '2', '1'])
  expect(cards[0].textContent).toContain('1 warming')
  expect(cards[1].textContent).toContain('1 posted today')
  expect(cards[2].textContent).toContain('31 copies left')
  expect(cards[3].textContent).toContain('Low · 0 copies left')
})

test('overview shows eligible sessions separately from profiles needing login', async () => {
  const members = [
    describeMember(profile, automation, now),
    describeMember(
      { ...profile, id: 'p2' as Id<'profiles'>, name: 'Bo', loggedIn: false },
      automation,
      now,
    ),
  ]
  const group = summarize(members, automation, '2026-12-03')
  request.mockResolvedValue([])
  view = mount()
  await view.render(
    <ModelContentProvider>
      <ModelOverview {...props} group={group} />
    </ModelContentProvider>,
  )
  expect(view.container.textContent).toContain('Upcoming sessions')
  expect(view.container.textContent).toContain('Needs login')
  expect(group.attention.map((p) => p.name)).toEqual(['Bo'])
  expect(group.warming).toBe(1)
  expect(members[1].nextAt).toBeUndefined()
})

test('profile defaults save independently from the model name', async () => {
  const group = summarize([], automation, '2026-12-03')
  view = mount()
  await view.render(<ModelProfilesPanel {...props} group={group} />)
  const click = async (text: string) => {
    const button = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text,
    )!
    await act(async () => button.click())
  }
  expect(view.container.textContent).toContain('No profiles yet')
  expect(view.container.textContent).toContain('Assign existing')
  expect(view.container.textContent).toContain('Create profiles')
  expect(view.container.querySelector('table, nav, input[type=search]')).toBeNull()
  await click('Profile defaults')
  const dialog = document.querySelector('[role="dialog"]')!
  const os = dialog.querySelector('select')!
  expect(os.value).toBe('windows')
  await act(async () => {
    os.value = 'macos'
    os.dispatchEvent(new Event('change', { bubbles: true }))
    dialog.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  })
  await click('Save defaults')
  expect(mutate).toHaveBeenCalledWith({ id: model.id, defaultOs: 'macos', pauseNewProfiles: true })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('profile pages reset on filtering and empty searches can be cleared', async () => {
  const members = Array.from({ length: 51 }, (_, i) =>
    describeMember(
      { ...profile, id: ('p' + i) as Id<'profiles'>, name: 'User ' + i },
      automation,
      now,
    ),
  )
  view = mount()
  await view.render(
    <ModelProfilesPanel {...props} group={summarize(members, automation, '2026-12-03')} />,
  )
  const root = view.container
  const search = root.querySelector<HTMLInputElement>('input[type=search]')!
  const filter = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value)
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  expect(root.querySelectorAll('tbody tr')).toHaveLength(50)
  await act(async () => root.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click())
  expect(root.querySelector('tbody')?.textContent).toContain('User 50')
  expect(root.querySelector('nav')?.textContent).toContain('51–51 of 51')
  await filter('user 22')
  expect(root.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(root.querySelector('nav')).toBeNull()
  await filter('missing')
  expect(root.textContent).toContain('No matching profiles')
  await act(async () =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Clear filters')!.click(),
  )
  expect(search.value).toBe('')
  expect(root.querySelector('nav')?.textContent).toContain('1–50 of 51')
})

test('bulk pause only affects selected profiles from this model', async () => {
  const group = summarize([describeMember(profile, automation, now)], automation, '2026-12-03')
  view = mount()
  await view.render(<ModelProfilesPanel {...props} group={group} />)
  await act(async () =>
    view!.container.querySelector<HTMLInputElement>('[aria-label="Select Ada"]')!.click(),
  )
  await act(async () =>
    [...view!.container.querySelectorAll('button')].find((b) => b.textContent === 'Pause')!.click(),
  )
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({ from: model.id, action: 'pause', profileIds: ['p1'] }),
  )
})
