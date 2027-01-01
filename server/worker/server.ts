import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'

export function isWorkerAuthorized(request: IncomingMessage): boolean {
  const key = process.env.INTERNAL_API_KEY?.trim()
  if (!key) return false
  const actual = Buffer.from(request.headers.authorization || '')
  const expected = Buffer.from(`Bearer ${key}`)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(value))
}

export function createWorkerServer() {
  return createServer((request, response) => {
    if (!isWorkerAuthorized(request)) return json(response, 401, { error: 'Unauthorized' })
    const path = new URL(request.url || '/', 'http://127.0.0.1').pathname
    if (path === '/health') return json(response, 200, { ok: true })
    return json(response, 404, { error: 'Not found' })
  })
}
