import { env } from '@/lib/env'
import { addApiBreadcrumb } from '@/lib/sentry'

let tokenGetter: (() => Promise<string | null>) | null = null

export function setTokenGetter(getter: () => Promise<string | null>) {
  tokenGetter = getter
}

const DEFAULT_TIMEOUT_MS = 30000
const DEFAULT_RETRY_ATTEMPTS = 3
const NO_RETRY_ATTEMPTS = 1
const AUTO_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//.test(path)) {
    return path
  }

  return new URL(path, `${env.apiUrl}/`).toString()
}

export type ApiFetchOptions = {
  method?: string
  body?: unknown
  timeout?: number
  signal?: AbortSignal
  maxRetries?: number
  onRetry?: RetryOptions['onRetry']
}

export function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  return apiRequest(path, options, 'application/json', (response) => response.json() as Promise<T>)
}

export function apiFetchBlob(path: string, options: ApiFetchOptions = {}): Promise<Blob> {
  return apiRequest(path, options, '*/*', (response) => response.blob())
}

async function apiRequest<T>(
  path: string,
  options: ApiFetchOptions,
  accept: string,
  readResponse: (response: Response) => Promise<T>,
): Promise<T> {
  const { maxRetries, onRetry, ...fetchOptions } = options
  const retryAttempts =
    maxRetries ?? getDefaultRetryAttempts(fetchOptions.method)

  return withRetry(
    () => apiFetchOnce(path, fetchOptions, accept, readResponse),
    { maxRetries: retryAttempts, onRetry },
  )
}

function getDefaultRetryAttempts(method?: string) {
  const normalizedMethod = (method ?? 'GET').toUpperCase()
  return AUTO_RETRY_METHODS.has(normalizedMethod)
    ? DEFAULT_RETRY_ATTEMPTS
    : NO_RETRY_ATTEMPTS
}

async function apiFetchOnce<T>(
  path: string,
  options: ApiFetchOptions,
  accept: string,
  readResponse: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeout ?? DEFAULT_TIMEOUT_MS,
  )
  const signal = options.signal
    ? AbortSignal.any([controller.signal, options.signal])
    : controller.signal

  try {
    const headers: Record<string, string> = {
      'Content-Type': options.body instanceof Blob ? 'application/octet-stream' : 'application/json',
      Accept: accept,
    }

    if (tokenGetter) {
      try {
        const token = await waitForToken(tokenGetter(), signal)
        if (token) {
          headers['Authorization'] = `Bearer ${token}`
        }
      } catch {
        signal.throwIfAborted()
      }
    }

    const method = options.method ?? 'GET'
    const url = resolveApiUrl(path)
    const resp = await fetch(url, {
      method,
      headers,
      body: options.body instanceof Blob ? options.body : options.body ? JSON.stringify(options.body) : undefined,
      signal,
    })

    addApiBreadcrumb(method, path, resp.status)

    if (!resp.ok) {
      const text = await resp.text()
      let message = text || `HTTP ${resp.status}`
      try {
        const body = JSON.parse(text)
        const detail = body?.error?.message ?? body?.message ?? body?.error
        if (typeof detail === 'string' && detail.trim()) message = detail
      } catch {}
      throw new ApiError(message, resp.status)
    }

    if (resp.status === 204) return undefined as T
    return await readResponse(resp)
  } finally {
    clearTimeout(timeoutId)
  }
}

function waitForToken(promise: Promise<string | null>, signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const RETRYABLE_STATUSES = [429, 500, 502, 503, 504]
const MAX_RETRY_DELAY_MS = 10000
const BASE_DELAY_MS = 1000

export function isRetryableError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return RETRYABLE_STATUSES.includes(error.status)
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return true
  }
  return false
}

export type RetryOptions = {
  maxRetries?: number
  onRetry?: (attempt: number, delayMs: number, error: Error) => void
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxRetries = Math.max(1, opts.maxRetries ?? 3)
  let lastError: Error | undefined

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn()
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e))

      if (!isRetryableError(lastError)) {
        throw lastError
      }

      if (attempt === maxRetries - 1) {
        throw lastError
      }

      const delay = Math.min(
        BASE_DELAY_MS * Math.pow(2, attempt),
        MAX_RETRY_DELAY_MS,
      )
      const jitter = delay * 0.2 * Math.random()
      const totalDelay = delay + jitter

      opts.onRetry?.(attempt + 1, totalDelay, lastError)

      await new Promise((r) => setTimeout(r, totalDelay))
    }
  }

  throw lastError ?? new Error('Max retries exceeded')
}
