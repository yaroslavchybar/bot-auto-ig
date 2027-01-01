import { test, expect } from 'bun:test'
import { createWorkerServer } from './server.js'

test('worker only serves authenticated health checks', async () => {
  const previous = process.env.INTERNAL_API_KEY
  process.env.INTERNAL_API_KEY = 'test-key'
  const server = createWorkerServer()
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing worker address')
    const base = 'http://127.0.0.1:' + address.port
    const headers = { Authorization: 'Bearer test-key' }
    expect((await fetch(base + '/health')).status).toBe(401)
    expect((await fetch(base + '/health', { headers })).status).toBe(200)
    expect((await fetch(base + '/unknown', { method: 'POST', headers })).status).toBe(404)
  } finally {
    server.close()
    if (previous === undefined) delete process.env.INTERNAL_API_KEY
    else process.env.INTERNAL_API_KEY = previous
  }
})
