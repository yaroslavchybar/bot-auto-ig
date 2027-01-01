import { act } from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { useQuery } from 'convex/react'
import { ProfileForm } from '@/features/profiles/components/ProfileForm'
import { getCookieUpdate } from '@/features/profiles/utils/cookieJson'
import { mount } from './mount'

vi.mock('convex/react', () => ({ useQuery: vi.fn() }))

let view: ReturnType<typeof mount>
const saved = 'theme=dark'

async function renderForm() {
  view = mount()
  const onSave = vi.fn()
  await view.render(
    <ProfileForm
      initialData={{ name: 'Example', cookiesJson: saved }}
      saving={false}
      onSave={onSave}
      onCancel={vi.fn()}
    />,
  )
  return onSave
}

afterEach(async () => view.unmount())

async function click(label: string) {
  const item = [...view.container.querySelectorAll<HTMLElement>('button, label')].find((el) =>
    el.textContent?.startsWith(label),
  )!
  await act(async () => item.click())
}

async function editCookies(value: string) {
  const input = view.container.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('cookies stay hidden until expanded and reset restores the saved value', async () => {
  const onSave = await renderForm()
  expect(view.container.querySelector('textarea')).toBeNull()
  await click('Browser cookies')
  await editCookies('')
  expect(view.container.textContent).toContain('Will clear')
  await click('Reset')
  await click('Browser cookies')
  await click('Save changes')
  expect(onSave).toHaveBeenCalledOnce()
  expect(getCookieUpdate(onSave.mock.calls[0][0].cookiesJson, saved)).toBeUndefined()
})

test('invalid cookies reopen the editor and corrected drafts survive collapse', async () => {
  const onSave = await renderForm()
  await click('Browser cookies')
  await editCookies('[broken')
  await click('Browser cookies')
  await click('Save changes')
  expect(onSave).not.toHaveBeenCalled()
  expect(view.container.querySelector('textarea')?.value).toBe('[broken')
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain('JSON')
  await editCookies('theme=light')
  await click('Browser cookies')
  expect(view.container.querySelector('textarea')).toBeNull()
  await click('Save changes')
  expect(JSON.parse(onSave.mock.calls[0][0].cookiesJson)).toMatchObject([
    { name: 'theme', value: 'light' },
  ])
})

test('saved proxies load on demand and switching to direct clears the proxy on save', async () => {
  vi.mocked(useQuery).mockReturnValue({
    page: [
      {
        _id: 'p1',
        name: 'Office',
        proxyType: 'http',
        proxy: 'http://test:sample@example.com:8888',
        usage: { count: 1 },
      },
      {
        _id: 'p2',
        name: 'Full',
        proxyType: 'http',
        proxy: 'example.org:8888',
        usage: { count: 3 },
      },
    ],
    isDone: true,
  })
  const onSave = await renderForm()
  await click('Proxy')
  expect(useQuery).not.toHaveBeenCalled()
  await click('Saved proxies')
  expect(useQuery).toHaveBeenCalled()
  expect(view.container.querySelector('#saved-proxies button:disabled')?.textContent).toContain(
    'Full',
  )
  await click('Office')
  expect(view.container.querySelector('#saved-proxies')).toBeNull()
  await click('Direct')
  await click('Proxy')
  const address = view.container.querySelector<HTMLInputElement>('#proxy')!
  expect(address.value).toBe('example.com:8888 (•••)')
  await act(async () => address.focus())
  expect(address.value).toBe('example.com:8888:test:sample')
  await act(async () => address.blur())
  expect(address.value).toBe('example.com:8888 (•••)')
  await click('Save changes')
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ proxy: 'http://test:sample@example.com:8888' }),
  )
  await click('Direct')
  await click('Save changes')
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ proxy: '', proxyType: '' }))
})
