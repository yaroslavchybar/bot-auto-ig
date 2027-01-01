import * as React from 'react'
import { Link, useLocation } from '@/lib/router'
import {
  Users,
  Layers,
  Monitor,
  Boxes,
  ChartNoAxesCombined,
} from 'lucide-react'

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'

export const NAV_ITEMS = [
  { title: 'Dashboard', id: 'dashboard', to: '/dashboard', icon: ChartNoAxesCombined },
  { title: 'Models', id: 'models', to: '/models', icon: Layers },
  { title: 'Profiles', id: 'profiles', to: '/profiles', icon: Users },
  { title: 'Resources', id: 'resources', to: '/resources', icon: Boxes },
  { title: 'Browser View', id: 'vnc', to: '/vnc', icon: Monitor },
] as const
export type NavId = (typeof NAV_ITEMS)[number]['id']

type AppSidebarProps = React.ComponentProps<typeof Sidebar>

export function AppSidebar(props: AppSidebarProps) {
  const { pathname } = useLocation()
  const { setOpenMobile } = useSidebar()
  const navMain = [
    {
      title: 'Platform',
      items: NAV_ITEMS,
    },
  ] as const

  return (
    <Sidebar collapsible="icon" className="border-r border-line-soft" {...props}>
      <SidebarHeader>
        <div className="flex items-center justify-start px-1 group-data-[collapsible=icon]:justify-center">
          <SidebarTrigger className="size-8 text-muted-copy hover:text-ink" />
        </div>
      </SidebarHeader>
      <SidebarContent>
        {navMain.map((group) => (
          <SidebarGroup key={group.title}>
            <SidebarGroupLabel className="text-[10px] tracking-widest text-muted-copy/80 uppercase">
              {group.title}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === item.to || pathname.startsWith(`${item.to}/`)}
                      className="text-muted-copy hover:bg-panel-subtle hover:text-ink data-[active=true]:bg-panel-selected data-[active=true]:text-ink"
                    >
                      <Link to={item.to} onClick={() => setOpenMobile(false)}>
                        {item.icon && <item.icon />}
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
