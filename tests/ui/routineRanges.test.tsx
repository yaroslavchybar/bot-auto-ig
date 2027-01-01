import { act, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { useMutation, useQuery } from 'convex/react'
import type { Doc } from '../../convex/_generated/dataModel'
import { defaultRoutine } from '../../convex/routinePolicy'
import { ModelAutomation } from '@/features/automations/components/ModelAutomation'
import { mount } from './mount'

import { apiFetch } from '@/lib/api'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))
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

test('new automation belongs to the current model and can save defaults', async () => {
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(
    Object.assign(vi.fn(), {
      withOptimisticUpdate: () => {
        throw new Error('Unexpected optimistic update')
      },
    }),
  )
  view = mount()
  await view.render(<ModelAutomation model={{id: "model", name: "Routine"}} />)
  const tabs = document.querySelectorAll('nav[aria-label="Automation settings"] button')
  expect(Array.from(tabs, tab => tab.textContent)).toEqual(['General', 'Warm-up', 'Posting', 'Interests', 'AI settings'])
  expect(document.querySelector('#routine-model')).toBeNull()
  const create = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === 'Save automation',
  )!
  expect(create.disabled).toBe(false)
})

test('the sidebar follows feature switches and reset returns to General if the open tab disappears', async () => {
  const automation = {
    _id: 'automation',
    routine: { ...defaultRoutine, activity: { warmup_enabled: false, warmup_min_minutes: 12 } },
  } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<ModelAutomation automation={automation} model={{ id: 'model', name: 'Routine' }} />)

  const tabs = () => Array.from(document.querySelectorAll('nav button'), (tab) => tab.textContent)
  const toggle = async (name: string) => {
    const row = [...document.querySelectorAll('label')].find((label) => label.textContent === name)!
    await act(async () => row.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
  }

  expect(tabs()).toEqual(['General', 'Posting', 'Interests', 'AI settings'])
  await toggle('Posting')
  expect(tabs()).toEqual(['General', 'Interests', 'AI settings'])
  await toggle('Warm-up')
  expect(tabs()).toEqual(['General', 'Warm-up', 'Interests', 'AI settings'])
  await click('Warm-up')
  expect(document.querySelector<HTMLInputElement>('[aria-label="Daily browsing minimum"]')?.value).toBe('12')
  await click('Reset')
  expect(tabs()).toEqual(['General', 'Posting', 'Interests', 'AI settings'])
  expect(document.querySelector('nav [aria-current="page"]')?.textContent).toBe('General')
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
  await view.render(<ModelAutomation automation={automation} model={{id: "model", name: "Routine"}} />)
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
  await view.render(<ModelAutomation automation={automation} model={{id: "model", name: "Routine"}} />)
  await click('Posting')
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

test('the AI tab loads saved settings, edits a prompt, validates it, and saves with the automation', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(Object.assign(save, { withOptimisticUpdate: () => { throw new Error('Unused') } }))
  const ai = { interestMatch: { model: 'liquid/d1-ultra', prompt: 'Fishing content.' } }
  const automation = { _id: 'automation', name: 'Routine', modelIds: ['model'],
    routine: { ...defaultRoutine, ai } } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<ModelAutomation automation={automation} model={{id: "model", name: "Routine"}} />)
  await click('AI settings')
  expect(document.body.textContent).not.toContain('Profile screening')
  const input = document.querySelector<HTMLTextAreaElement>('#ai-interestMatch-prompt')!
  expect(input.value).toBe('Fishing content.')
  expect(document.querySelector('#ai-interestMatch-model')?.textContent).toContain('liquid/d1-ultra')
  await act(async () => document.querySelector('#ai-interestMatch-model')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  ))
  const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent === 'respan/span-02')!
  await act(async () => option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(document.querySelector('#ai-interestMatch-model')?.textContent).toContain('respan/span-02')
  const edit = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await edit(' ')
  expect(document.querySelector('footer')?.textContent).toContain('AI prompts must be')
  await edit('Fishing techniques and catches only.')
  expect(document.querySelector<HTMLTextAreaElement>('#ai-interestMatch-prompt')?.value).toBe('Fishing techniques and catches only.')
  await click('Save changes')
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ routine: expect.objectContaining({
    ai: { interestMatch: { model: 'respan/span-02', prompt: 'Fishing techniques and catches only.' } },
  }) }))
})

test('interests add separate AI-rewritten tags, retain combinations, and save all descriptions', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(Object.assign(save, { withOptimisticUpdate: () => { throw new Error('Unused') } }))
  vi.mocked(apiFetch).mockResolvedValueOnce({ description: 'Content featuring dancing or singing performances.' })
    .mockResolvedValueOnce({ description: 'Fishing techniques and angling trips.' })
  const automation = { _id: 'automation', name: 'Routine', modelIds: ['model'], routine: defaultRoutine } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<ModelAutomation automation={automation} model={{id: "model", name: "Routine"}} />)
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
    { label: 'dancing, singing', description: 'Content featuring dancing or singing performances.' },
    { label: 'fishing content', description: 'Fishing techniques and angling trips.' },
  ] }) }))
})

test('an interest edit requires a new AI interpretation and failed rewriting keeps the draft', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  vi.mocked(useQuery).mockReturnValue([])
  vi.mocked(useMutation).mockReturnValue(Object.assign(save, { withOptimisticUpdate: () => { throw new Error('Unused') } }))
  vi.mocked(apiFetch).mockRejectedValueOnce(new Error('AI unavailable'))
    .mockResolvedValueOnce({ description: 'Fishing content excluding competitions.' })
  const automation = { _id: 'automation', name: 'Routine', modelIds: ['model'],
    routine: { ...defaultRoutine, interests: [{ label: 'fishing', description: 'Fishing content.' }] } } as unknown as Doc<'automations'>
  view = mount()
  await view.render(<ModelAutomation automation={automation} model={{id: "model", name: "Routine"}} />)
  await click('Interests')
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit fishing"]')!.click())
  const input = document.querySelector<HTMLInputElement>('#routine-interest')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'fishing, no competitions')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Update interest')
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('AI unavailable')
  expect(input.value).toBe('fishing, no competitions')
  await click('Save changes')
  expect(save).not.toHaveBeenCalled()
  await click('Update interest')
  await click('Save changes')
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ routine: expect.objectContaining({ interests: [
    { label: 'fishing, no competitions', description: 'Fishing content excluding competitions.' },
  ] }) }))
})
