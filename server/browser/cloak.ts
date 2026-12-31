import logger, { addLogContext, redactCookieLogValues } from '../shared/logger.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { launchPersistentContext, binaryInfo } from 'cloakbrowser'
import {
  parseProxy,
  describeProxyLaunchError,
  BROWSER_WINDOW_WIDTH,
  BROWSER_WINDOW_HEIGHT,
} from './config.js'
import { shutdownSignal, sleep } from './lifecycle.js'
import { focusPageContent } from './focus.js'
import { installDesktopPointer } from './desktopPointer.js'
import { acquireBrowserSlot } from './budget.js'
import { allocateDisplay, type Display } from './display.js'
import type { BrowserContext, Page, Cookie } from 'playwright-core'
import {
  profilesGetByName,
  profilesUpdateByName,
  type DbProfileRow,
} from '../shared/convexClient.js'
import { startFilePicker, pickerSocket } from './filePicker.js'
import { DISK_CACHE_BYTES, pruneProfileCache } from './profileCache.js'
import { startDomInspector } from './domInspector.js'
import { saveUnreadChatsAtClose } from './unreadChats.js'
import { acquireProfileLock, profileDirectory } from '../profiles/paths.js'

export type BrowserSession = {
  context: BrowserContext
  page: Page
  profile: DbProfileRow
  display?: Display
  close: () => Promise<void>
  closed: Promise<void>
}

export function clearSavedWindowPlacement(profileDir: string): void {
  const prefsPath = path.join(profileDir, 'Default', 'Preferences')
  try {
    if (!fs.existsSync(prefsPath)) return
    const prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'))
    if (!prefs || typeof prefs !== 'object' || !prefs.browser) return
    if (!('window_placement' in prefs.browser)) return
    delete prefs.browser.window_placement
    fs.writeFileSync(prefsPath, JSON.stringify(prefs))
  } catch {}
}

function storedCookies(profile: DbProfileRow): Cookie[] {
  if (!profile.cookiesJson) return []
  try {
    const value = JSON.parse(profile.cookiesJson)
    const cookies = Array.isArray(value) ? value : value?.cookies
    return Array.isArray(cookies) ? cookies : []
  } catch {
    return []
  }
}

async function saveSession(profile: DbProfileRow, context: BrowserContext, browserSessionId: string): Promise<void> {
  let stage = 'read cookies from browser'
  try {
    const cookies = await context.cookies()
    const cookiesJson = JSON.stringify(cookies)
    if (profile.cookiesJson === cookiesJson) return
    stage = 'write cookies to database'
    await profilesUpdateByName(profile.name, {
      name: profile.name,
      cookiesJson,
      browserSessionId,
    })
    profile.cookiesJson = cookiesJson
  } catch (error) {
    logger.error({
      event: 'browser.cookies_save',
      profileId: profile.id,
      profileName: profile.name,
      stage,
      error,
    })
    throw error
  }
}

type SessionOptions = {
  signal?: AbortSignal
  headless?: boolean
  display?: string
  proxyOverride?: string
  inspect?: boolean
}

export function cloakPlatform(fingerprintOs: unknown): 'windows' | 'macos' {
  const os = String(fingerprintOs || '')
    .trim()
    .toLowerCase()
  return os === 'mac' || os === 'macos' ? 'macos' : 'windows'
}

export function cloakSeed(
  profileDir: string,
  platform: string,
  persistedSeed?: unknown,
): { seed: number; isNew: boolean } {
  const seedPath = path.join(profileDir, 'cloak-seed.json')
  let cachedSeed: number | undefined
  let cachedPlatform: unknown
  try {
    const cached = JSON.parse(fs.readFileSync(seedPath, 'utf8'))
    if (Number.isSafeInteger(cached.seed)) {
      cachedSeed = cached.seed
      cachedPlatform = cached.platform
    }
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
  }
  if (Number.isSafeInteger(persistedSeed)) {
    const seed = persistedSeed as number
    if (cachedPlatform !== platform || cachedSeed !== seed)
      fs.writeFileSync(seedPath, JSON.stringify({ platform, seed }))
    return { seed, isNew: false }
  }
  if (cachedPlatform === platform && cachedSeed !== undefined)
    return { seed: cachedSeed, isNew: false }
  const seed = crypto.randomInt(10000, 100000)
  fs.writeFileSync(seedPath, JSON.stringify({ platform, seed }))
  return { seed, isNew: true }
}

async function persistSeed(profile: DbProfileRow, seed: number): Promise<void> {
  const updated = await profilesUpdateByName(profile.name, {
    name: profile.name,
    fingerprintSeed: seed,
  })
  if (updated === null) throw new Error('Profile was not found while saving fingerprint seed')
  profile.fingerprintSeed = seed
}

async function browserOptions(profile: DbProfileRow, profileDir: string, options: SessionOptions) {
  const platform = cloakPlatform(profile.fingerprintOs)
  const { seed } = cloakSeed(profileDir, platform, profile.fingerprintSeed)
  if (profile.fingerprintSeed !== seed) await persistSeed(profile, seed)
  const proxy = parseProxy(
    options.proxyOverride ?? profile.proxy,
    options.proxyOverride ? undefined : profile.proxyType,
  )
  return {
    userDataDir: profileDir,
    headless: options.headless ?? false,
    releaseChannel: 'stable' as const,
    locale: 'en-US',
    viewport: { width: BROWSER_WINDOW_WIDTH, height: BROWSER_WINDOW_HEIGHT },
    args: [
      `--disk-cache-size=${DISK_CACHE_BYTES}`,
      `--fingerprint=${seed}`,
      `--fingerprint-platform=${platform}`,
      '--fingerprint-portable-cookies',
      `--fingerprint-screen-width=${BROWSER_WINDOW_WIDTH}`,
      `--fingerprint-screen-height=${BROWSER_WINDOW_HEIGHT}`,
      ...(options.inspect
        ? ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1']
        : []),
    ],
    proxy,
    geoip: Boolean(proxy),
    humanize: true,
    humanPreset: 'careful' as const,
    ...(process.env.CLOAKBROWSER_LICENSE_KEY
      ? { licenseKey: process.env.CLOAKBROWSER_LICENSE_KEY }
      : {}),
    launchOptions: {
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      env: {
        ...process.env,
        ...(options.display ? { DISPLAY: options.display } : {}),
      },
    },
  }
}

export class BrowserLaunchTimeout extends Error {
  constructor(readonly cleanup: Promise<void>) {
    super('Browser launch timed out')
  }
}

const LAUNCH_TIMEOUT_MS = 90_000

function withLaunchTimeout<T>(promise: Promise<T>, close: () => Promise<void>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new BrowserLaunchTimeout(close()))
    }, LAUNCH_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export function cloakBinaryNote(): string {
  let tier = 'unknown'
  let version = ''
  try {
    const info = typeof binaryInfo === 'function' ? binaryInfo() : undefined
    if (info && typeof info.tier === 'string') tier = info.tier
    if (info && typeof info.version === 'string') version = info.version
  } catch {}
  const key = (process.env.CLOAKBROWSER_LICENSE_KEY || '').trim() ? 'set' : 'missing'
  const label = `Cloak binary: ${tier}${version ? ` ${version}` : ''} (license key ${key})`
  if (tier !== 'pro' && tier !== 'unknown')
    return `WARN: ${label} — this app targets the Pro binary`
  return `INFO: ${label}`
}

export async function openBrowserSession(
  profileName: string,
  options: SessionOptions = {},
): Promise<BrowserSession> {
  const signal = options.signal ? AbortSignal.any([shutdownSignal, options.signal]) : shutdownSignal
  signal.throwIfAborted()
  const profileDir = profileDirectory(profileName)
  const devToolsPortFile = path.join(profileDir, 'DevToolsActivePort')
  let profileLockLost = false
  let closeAfterLockLoss = () => {}
  const { release: releaseLock, value: { browserSessionId } } = await acquireProfileLock(profileName, signal, () => {
    profileLockLost = true
    closeAfterLockLoss()
  })
  let profile: DbProfileRow | undefined
  try {
    profile = (await profilesGetByName(profileName)) ?? undefined
    if (!profile) throw new Error(`Profile not found: ${profileName}`)
    redactCookieLogValues(...storedCookies(profile)
      .filter(cookie => typeof cookie?.value === 'string' && /session|csrf|auth|token/i.test(cookie.name))
      .map(cookie => cookie.value))
    if (profile.status === 'deleting' || profile.pendingRenameFrom)
      throw new Error('Profile maintenance is in progress')
    if (profileLockLost) throw new Error('Profile lock disconnected')
    fs.mkdirSync(profileDir, { recursive: true })
    fs.rmSync(devToolsPortFile, { force: true })
    clearSavedWindowPlacement(profileDir)
    await pruneProfileCache(profileDir)
  } catch (error) {
    try {
      await releaseLock()
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Browser startup and cleanup failed')
    }
    throw error
  }
  addLogContext({ browserRuntime: cloakBinaryNote() })
  let releaseSlot: (() => void) | undefined
  let display: Display | undefined
  let context: BrowserContext | undefined
  let launch: Promise<BrowserContext> | undefined
  let initialCookieSave: Promise<void> | undefined
  let stopFilePicker: (() => void) | undefined
  let stopDomInspector: (() => Promise<void>) | undefined
  let stopDesktopPointer: (() => void) | undefined
  let ready = false
  let browserClosed = false
  let budgetLost = false
  let resourcesAcquired = false
  let closing: Promise<void> | undefined
  let resolveClosed!: () => void
  let rejectClosed!: (error: unknown) => void
  const closed = new Promise<void>((resolve, reject) => {
    resolveClosed = resolve
    rejectClosed = reject
  })
  void closed.catch(() => undefined)

  const close = (): Promise<void> => {
    closing ??= Promise.resolve().then(async () => {
      signal.removeEventListener('abort', requestClose)
      if (launch) {
        try {
          context = await launch
        } catch {}
      }
      const errors: unknown[] = []
      const steps = [
        () => initialCookieSave?.catch(() => undefined),
        () => ready && !browserClosed && profile && context ? saveUnreadChatsAtClose(context, profile.id) : undefined,
        () => stopDomInspector?.(),
        () => stopDesktopPointer?.(),
        () => stopFilePicker?.(),
        () =>
          ready && !browserClosed && profile && context ? saveSession(profile, context, browserSessionId) : undefined,
        () => (!browserClosed ? context?.close() : undefined),
        () => fs.rmSync(devToolsPortFile, { force: true }),
        () => display?.close(),
        releaseLock,
        () => releaseSlot?.(),
      ]
      for (const step of steps) {
        try {
          await step()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Browser cleanup failed')
    })
    closing.then(resolveClosed, rejectClosed)
    return closing
  }
  const requestClose = () => {
    if (!resourcesAcquired) return
    void close().catch(() => undefined)
  }
  closeAfterLockLoss = requestClose
  const checkStartup = () => {
    if (profileLockLost) throw new Error('Profile lock disconnected')
    signal.throwIfAborted()
    if (budgetLost) throw new Error('Browser resource budget disconnected')
    if (browserClosed) throw new Error('Browser closed during startup')
    if (closing) throw new Error('Browser is closing during startup')
  }

  try {
    checkStartup()
    releaseSlot = await acquireBrowserSlot(signal, () => {
      budgetLost = true
      if (context) requestClose()
    })
    checkStartup()
    profile = (await profilesGetByName(profileName)) ?? undefined
    if (!profile) throw new Error(`Profile not found: ${profileName}`)
    if (profile.status === 'deleting' || profile.pendingRenameFrom)
      throw new Error('Profile maintenance is in progress')
    checkStartup()
    display = options.headless ? undefined : await allocateDisplay(profileName)
    checkStartup()
    const launchOptions = await browserOptions(profile, profileDir, {
      ...options,
      display: display?.display ?? options.display,
    })
    if (display && !options.inspect) launchOptions.humanize = false
    checkStartup()
    let launchError: unknown
    for (let attempt = 0; attempt < 4; attempt++) {
      checkStartup()
      try {
        launch = launchPersistentContext(launchOptions)
        context = await withLaunchTimeout(launch, close)
        launchError = undefined
        break
      } catch (error) {
        if (error instanceof BrowserLaunchTimeout) throw error
        launchError = error
        const message = error instanceof Error ? error.message : String(error)
        if (!/session limit|concurrent session/i.test(message) || attempt === 3) break
        logger.info({ event: 'browser.seat_retry', attempt: attempt + 1, maxAttempts: 3 })
        await sleep(10_000)
      }
    }
    if (!context) {
      throw describeProxyLaunchError(profile.name, launchOptions.proxy, launchError)
    }
    if (display) stopFilePicker = await startFilePicker(context, pickerSocket(display.vncPort))
    if (display && !options.inspect)
      stopDesktopPointer = await installDesktopPointer(context, display)
    context.once('close', () => {
      browserClosed = true
      requestClose()
    })
    resourcesAcquired = true
    signal.addEventListener('abort', requestClose, { once: true })
    checkStartup()
    const cookies = storedCookies(profile)
    await context.clearCookies()
    if (cookies.length) await context.addCookies(cookies)
    const page = context.pages()[0] || (await context.newPage())
    if (page.url() === 'about:blank') {
      await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
        timeout: 45_000,
      })
    }
    await focusPageContent(page)
    try {
      checkStartup()
      initialCookieSave = saveSession(profile, context, browserSessionId)
      await initialCookieSave
    } catch {
      logger.info({ event: 'browser.cookies_refresh', outcome: 'skipped', retryAtClose: true })
    }
    checkStartup()
    if (options.inspect) {
      try {
        const inspector = await startDomInspector(context, profileDir)
        if (closing) await inspector.close()
        else stopDomInspector = inspector.close
      } catch (error) {
        logger.error({ event: 'browser.inspector_start', outcome: 'error', error })
      }
    }
    checkStartup()
    ready = true
    return { context, page, profile, display, close, closed }
  } catch (error) {
    if (error instanceof BrowserLaunchTimeout) throw error
    try {
      await close()
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Browser startup and cleanup failed')
    }
    throw error
  }
}
