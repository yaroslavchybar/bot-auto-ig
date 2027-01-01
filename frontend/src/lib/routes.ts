import { lazy } from 'react'
const AnalyticsPage = lazy(() =>
  import('@/features/analytics/AnalyticsPage').then((module) => ({
    default: module.AnalyticsPage,
  })),
)
const ModelsPage = lazy(() =>
  import('@/features/models/ModelsPage').then((module) => ({ default: module.ModelsPage })),
)
const ProfilesPage = lazy(() =>
  import('@/features/profiles/ProfilesPage').then((module) => ({ default: module.ProfilesPage })),
)
const ResourcesPage = lazy(() => import('@/features/ResourcesPage'))
const VncPage = lazy(() =>
  import('@/features/vnc/VncPage').then((module) => ({ default: module.VncPage })),
)
const VncSessionPage = lazy(() =>
  import('@/features/vnc/VncSessionPage').then((module) => ({ default: module.VncSessionPage })),
)
const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((module) => ({ default: module.LoginPage })),
)
import type { NavId } from '@/components/layout/app-sidebar'

export type RouteMeta = {
  Page: React.ComponentType
  breadcrumb: string
  navId?: NavId
}

export const ROUTE_META: Record<string, RouteMeta> = {
  '/dashboard': { Page: AnalyticsPage, breadcrumb: 'Dashboard', navId: 'dashboard' },
  '/models': { Page: ModelsPage, breadcrumb: 'Models', navId: 'models' },
  '/models/:modelId': { Page: ModelsPage, breadcrumb: 'Models', navId: 'models' },
  '/models/:modelId/:tab': { Page: ModelsPage, breadcrumb: 'Models', navId: 'models' },
  '/profiles': { Page: ProfilesPage, breadcrumb: 'Profiles', navId: 'profiles' },
  '/resources': { Page: ResourcesPage, breadcrumb: 'Resources', navId: 'resources' },
  '/resources/proxies': { Page: ResourcesPage, breadcrumb: 'Resources', navId: 'resources' },
  '/vnc': { Page: VncPage, breadcrumb: 'Browser View', navId: 'vnc' },
  '/vnc/session/:automationId/:profileName': {
    Page: VncSessionPage,
    breadcrumb: 'Live Session',
    navId: 'vnc',
  },
  '/login': { Page: LoginPage, breadcrumb: 'Sign In' },
}
