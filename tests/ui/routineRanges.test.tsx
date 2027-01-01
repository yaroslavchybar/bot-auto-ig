import { act, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { useMutation, useQuery } from 'convex/react'
import type { Doc } from '../../convex/_generated/dataModel'
import { defaultRoutine } from '../../convex/routinePolicy'
import { RoutinePopup } from '@/features/automations/components/RoutinePopup'
import { mount } from './mount'

vi.mock('convex/react', () => ({ useMutation: vi.fn(), useQuery: vi.fn() }))
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => children,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

let view: ReturnType<typeof mount> | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent === text)!
  await act(async () => button.click())
}

async function setNumber(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('new automation footer names the first missing requirement', async () => {
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(
    Object.assign(vi.fn(), {
      withOptimisticUpdate: () => {
        throw new Error('Unexpected optimistic update')
      },
    }),
  )
  view = mount()
  await view.render(<RoutinePopup onClose={() => {}} />)
  const tabs = document.querySelectorAll('nav[aria-label="Automation settings"] button')
  expect(Array.from(tabs, tab => tab.textContent)).toEqual(['General', 'Warm-up', 'Profiles', 'Interests'])
  expect(document.querySelector('footer')?.textContent).toContain('Add a name')
  const create = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === 'Create automation',
  )!
  expect(create.disabled).toBe(true)
})

test('warm-up editor shows default schedules and saves changed browsing settings', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(Object.assign(save, {
    withOptimisticUpdate: () => { throw new Error('Unused') },
  }))
  const automation = { _id: 'automation', name: 'Routine', modelIds: ['model'],
    routine: { ...defaultRoutine, activity: {} } } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<RoutinePopup automation={automation} onClose={() => {}} />)
  await click('Warm-up')
  for (const [label, min, max] of [
    ['Daily browsing', '10', '20'], ['Session length', '5', '10'],
    ['Rest between sessions', '60', '120'],
  ]) {
    expect(document.querySelector<HTMLInputElement>(`input[aria-label="${label} minimum"]`)?.value).toBe(min)
    expect(document.querySelector<HTMLInputElement>(`input[aria-label="${label} maximum"]`)?.value).toBe(max)
  }
  const toggle = (text: string) => [...document.querySelectorAll('label')]
    .find(element => element.textContent === text)!.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle('Home feed').getAttribute('aria-checked')).toBe('true')
  expect(toggle('Reels scroll').getAttribute('aria-checked')).toBe('true')
  await click('Stories')
  expect(toggle('Watch stories before feed').getAttribute('aria-checked')).toBe('true')
  await setNumber('Daily browsing minimum', '15')
  await act(async () => toggle('Home feed').click())
  await click('Save changes')
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    routine: expect.objectContaining({ activity: {
      warmup_min_minutes: 15, warmup_max_minutes: 20, browse_home_feed: false,
    } }),
  }))
})

test('post targets load, reject reversed ranges, and save', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(
    Object.assign(save, {
      withOptimisticUpdate: () => {
        throw new Error('Unexpected optimistic update')
      },
    }),
  )
  const automation = {
    _id: 'automation',
    _creationTime: 1,
    name: 'Routine',
    modelIds: ['model'],
    routine: { ...defaultRoutine, warmupMinPosts: 3, warmupMaxPosts: 6,
      activity: { stories_max: 99, reels_min: 99, post_view_min_seconds: 99, profile_visit_chance: 42, watch_stories: false } },
    createdAt: 1,
    updatedAt: 1,
  } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<RoutinePopup automation={automation} onClose={() => {}} />)
  await click('Warm-up')
  expect(document.body.textContent).toContain('Posting continues to the 3–6 post target.')
  expect(
    document.querySelector<HTMLInputElement>('input[aria-label="Post target minimum"]')?.value,
  ).toBe('3')
  expect(
    document.querySelector<HTMLInputElement>('input[aria-label="Post target maximum"]')?.value,
  ).toBe('6')
  await setNumber('Post target minimum', '8')
  expect(document.querySelector('footer')?.textContent).toContain('min no greater than max')
  await click('Save changes')
  expect(save).not.toHaveBeenCalled()
  await setNumber('Post target minimum', '4')
  await click('Save changes')
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'automation',
      routine: expect.objectContaining({
        warmupMinPosts: 4,
        warmupMaxPosts: 6,
        activity: { watch_stories: false },
      }),
    }),
  )
})

test('interests save the entered phrases', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(Object.assign(save, { withOptimisticUpdate: () => { throw new Error('Unused') } }))
  const automation = { _id: 'automation', name: 'Routine', modelIds: ['model'], routine: defaultRoutine } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<RoutinePopup automation={automation} onClose={() => {}} />)
  await click('Interests')
  const setDraft = async (text: string) => {
    const input = document.querySelector<HTMLInputElement>('#routine-interest')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await setDraft('dancing, singing')
  expect(document.querySelector('footer')?.textContent).toContain('Add or discard')
  await click('Add interest')
  expect(document.querySelector('ul[aria-label="Saved interests"]')?.textContent).toContain('dancing, singing')
  expect(document.querySelector('ul[aria-label="Saved interests"]')?.children.length).toBe(1)
  await setDraft('fishing content')
  await click('Add interest')
  await click('Save changes')
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ routine: expect.objectContaining({ interests: [
    { label: 'dancing, singing' },
    { label: 'fishing content' },
  ] }) }))
})
