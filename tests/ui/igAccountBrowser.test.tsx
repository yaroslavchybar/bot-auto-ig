import { act } from 'react'
import { apiFetch } from '@/lib/api'
import { IgAccountsPage } from '@/features/ig-accounts/IgAccountsPage'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { mount } from './mount'
import { AccountsList } from '../../frontend/src/features/ig-accounts/components/AccountsList'
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))
vi.mock('@/lib/router', () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams()],
}))
const layout = vi.hoisted(() => ({ mobile: false }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => layout.mobile }))
let view: ReturnType<typeof mount> | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})
test.each([false, true])(
  'account list uses browser connection status on mobile=%s',
  async (mobile) => {
    layout.mobile = mobile
    view = mount()
    await view.render(
      <AccountsList
        accounts={[
          { id: 'account', username: 'example', status: 'connected', profileId: 'profile' },
        ]}
        loading={false}
      />,
    )
    expect(view.container.textContent).toContain('Connected')
    expect(view.container.textContent).not.toContain('Reconnect')
    expect(view.container.textContent).not.toContain('Logout')
  },
)

test.each([false, true])(
  'confirming deletion refreshes the account list on mobile=%s',
  async (mobile) => {
    layout.mobile = mobile
    const request = vi
      .mocked(apiFetch)
      .mockReset()
      .mockResolvedValueOnce({
        page: [{ id: 'account', username: 'example', status: 'connected', profileId: 'profile' }],
        isDone: true,
      })
      .mockRejectedValueOnce(new Error('Stop the linked profile'))
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ page: [], isDone: true })
    view = mount()
    await view.render(<IgAccountsPage />)
    const open = () =>
      view!.container.querySelector<HTMLButtonElement>('[aria-label="Delete @example"]')!.click()
    const action = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
        .find((button) => button.textContent === label)!
        .click()
    await act(async () => open())
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'paused and unlinked',
    )
    await act(async () => action('Cancel'))
    expect(request).toHaveBeenCalledTimes(1)
    await act(async () => open())
    await act(async () => action('Delete account'))
    expect(request).toHaveBeenLastCalledWith(
      '/api/ig-accounts/credentials/account?profileId=profile',
      { method: 'DELETE' },
    )
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'Stop the linked profile',
    )
    await act(async () => action('Delete account'))
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(view.container.textContent).toContain('No accounts')
  },
)
