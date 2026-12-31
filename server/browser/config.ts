export const BROWSER_WINDOW_WIDTH = 1366
export const BROWSER_WINDOW_HEIGHT = 768

export { parseProxy } from '../shared/proxy.js'

export function proxyHostForMessage(
  proxy: { server: string } | undefined,
): string {
  if (!proxy) return ''
  try {
    return new URL(proxy.server).host || proxy.server
  } catch {
    return proxy.server
  }
}

export function describeProxyLaunchError(
  profileName: string,
  proxy: { server: string } | undefined,
  error: unknown,
): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (proxy && /public proxy IP|geoip/i.test(message)) {
    return new Error(
      `Proxy ${proxyHostForMessage(proxy)} for profile "${profileName}" is unreachable: ` +
        `could not detect public IP through it. Check proxy credentials/type or try again.`,
      { cause: error },
    )
  }
  return error instanceof Error ? error : new Error(String(error))
}
