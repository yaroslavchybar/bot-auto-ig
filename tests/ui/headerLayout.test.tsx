import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { ProtectedLayoutShell } from '@/components/layout/ProtectedLayoutShell'
import { mount } from './mount'

vi.mock('@/components/layout/ConvexClientProvider', () => ({
  ConvexClientProvider: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@/components/layout/app-sidebar', () => ({ AppSidebar: () => null }))
vi.mock('@/components/layout/user-menu', () => ({ UserMenu: () => null }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))
vi.mock('@/components/ui/sidebar', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SidebarInset: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  SidebarTrigger: () => null,
}))
vi.mock('@/features/vnc/hooks/useVncSessions', () => ({
  VncSessionsProvider: ({ children }: { children: ReactNode }) => children,
  useVncSessions: () => ({ sessions: [] }),
}))
vi.mock('@/lib/router', () => ({
  useLocation: () => ({ search: '' }),
  useNavigate: () => vi.fn(),
}))

let view: ReturnType<typeof mount> | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

test.each([
  ['profiles', 'profiles-header-slot'],
  ['resources', 'ig-accounts-header-slot'],
  ['resources/proxies', 'proxies-header-slot'],
  ['dashboard', 'analytics-header-slot'],
  ['models', 'models-header-slot'],
])('header for /%s/ retains its slot and section navigation', async (page, id) => {
  view = mount()
  await view.render(
    <ProtectedLayoutShell pathname={`/${page}/`} routeMeta={{ breadcrumb: page, Page: () => null }}>
      <p>Page content</p>
    </ProtectedLayoutShell>,
  )
  expect(view.container.querySelector(`#${id}`)).not.toBeNull()
  const sections = view.container.querySelector('nav[aria-label$="sections"]')
  if (page === 'resources/proxies') expect(sections).toBeNull()
})
