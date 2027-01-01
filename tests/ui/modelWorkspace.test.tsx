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
  usernameDone: undefined,
  fullNameDone: undefined,
  startedAt: undefined,
  issue: undefined,
  budgetDate: undefined,
  nextRunAt: 0,
}

test('empty overview offers creation and multi-upload without empty panels or stock warnings', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/available-count') ? { available: 3 } : [],
  )
  view = mount()
  await view.render(
    <ModelContentProvider>
      <ModelOverview {...props} group={summarize([], automation, '2026-12-03')} />
    </ModelContentProvider>,
  )
  expect(view.container.textContent).toContain('Assign existing')
  expect(view.container.querySelectorAll('input[type=file][multiple]')).toHaveLength(2)
  expect(view.container.textContent).not.toMatch(
    /Upcoming sessions|Low post|Needs attention|Warming up/,
  )
  const submit = view.container.querySelector('form')!
  await act(async () => {
    submit.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(request).toHaveBeenCalledWith(
    '/api/ig-accounts/create-batch',
    expect.objectContaining({ body: { modelId: model.id, count: 1 } }),
  )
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
