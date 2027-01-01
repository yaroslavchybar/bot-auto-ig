import type { ReactNode } from 'react'
import { UserMenu } from '@/components/layout/user-menu'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { ConvexClientProvider } from '@/components/layout/ConvexClientProvider'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from '@/components/ui/breadcrumb'
import { parseSidebarOpen } from '@/lib/sidebar-state'
import type { RouteMeta } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { useVncSessions, VncSessionsProvider } from '@/features/vnc/hooks/useVncSessions'

type ProtectedLayoutShellProps = {
  routeMeta: RouteMeta
  pathname: string
  children: ReactNode
}

const PAGE_HEADER_SLOT_IDS: Partial<Record<string, string>> = {
  '/analytics': 'analytics-header-slot',
  '/profiles': 'profiles-header-slot',
  '/ig-accounts': 'ig-accounts-header-slot',
  '/proxies': 'proxies-header-slot',
  '/automations': 'automations-header-slot',
  '/models': 'models-header-slot',
}

function readSidebarDefaultOpen() {
  if (typeof document === 'undefined') return true
  return parseSidebarOpen(document.cookie)
}

export function ProtectedLayoutShell(props: ProtectedLayoutShellProps) {
  const pathname = props.pathname.replace(/\/+$/, '') || '/'
  const vncActive = pathname === '/vnc' || pathname.startsWith('/vnc/session/')
  return (
    <VncSessionsProvider enabled={vncActive}>
      <LayoutShell {...props} pathname={pathname} />
    </VncSessionsProvider>
  )
}

function LayoutShell({ routeMeta, pathname, children }: ProtectedLayoutShellProps) {
  const breadcrumb = routeMeta.breadcrumb ?? 'Profiles Manager'
  const showVncCount = pathname === '/vnc'
  const showVncSession = pathname.startsWith('/vnc/session/')
  const pageHeaderSlotId = PAGE_HEADER_SLOT_IDS[pathname]

  return (
    <ConvexClientProvider>
      <SidebarProvider
        data-app-shell
        defaultOpen={readSidebarDefaultOpen()}
        className="h-svh min-w-0 overflow-hidden"
      >
        <AppSidebar />
        <SidebarInset className="min-h-0 min-w-0 overflow-hidden bg-transparent">
          <header className="relative z-10 flex h-16 shrink-0 items-center gap-2 border-b border-line-soft bg-panel-subtle group-has-[[data-collapsible=icon]]/sidebar-wrapper:h-12">
            <div className={cn('flex min-w-0 items-center gap-2 px-4', showVncSession && 'flex-1')}>
              <SidebarTrigger className="-ml-1 size-8 text-muted-copy hover:text-ink md:hidden" />
              {showVncSession ? (
                <div id="vnc-session-header-slot" className="flex min-w-0 flex-1" />
              ) : (
                <Breadcrumb className="min-w-0">
                  <BreadcrumbList>
                    <BreadcrumbItem className="flex items-center gap-2">
                      <BreadcrumbPage className="page-title-gradient text-lg font-medium">
                        {breadcrumb}
                      </BreadcrumbPage>
                      {showVncCount ? <VncActiveCount /> : null}
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
              )}
            </div>
            {pageHeaderSlotId ? (
              <div
                id={pageHeaderSlotId}
                className="hidden min-w-0 flex-1 items-center justify-end md:flex"
              />
            ) : null}
            <div className="ml-auto flex items-center gap-2 px-4">
              <ThemeToggle />
              <UserMenu />
            </div>
          </header>
          <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pt-0">
            <div className="min-h-0 min-w-0 flex-1">{children}</div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </ConvexClientProvider>
  )
}

function VncActiveCount() {
  const { sessions } = useVncSessions()
  return <span className="font-mono text-xs text-subtle-copy">[{sessions.length} live]</span>
}
