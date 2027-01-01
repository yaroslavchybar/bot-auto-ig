import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

for (const cleanupFails of [false, true]) {
  test(`shutdown stops runtime before exit (cleanup failure: ${cleanupFails})`, () => {
    const result = spawnSync('bun', ['--eval', `
      import { mock } from 'bun:test'
      import assert from 'node:assert/strict'
      const calls = []
      mock.module('./server/shared/convexRealtime.ts', () => ({ closeConvexRealtime: async () => { calls.push('realtime') } }))
      mock.module('./server/shared/runtime.ts', () => ({
        runtimeRequest: async path => {
          calls.push(path)
          if (${cleanupFails}) throw Error('Fixture cleanup failed')
        },
        stopRuntime: async () => { calls.push('stop') },
      }))
      mock.module('./server/shared/logger.ts', () => ({
        logOperation: async (_event, _fields, fn) => fn(),
        addLogContext() {},
        redactLogValues() {},
      }))
      const { registerShutdownHandlers } = await import('./server/automation/shutdown.ts')
      const originalExit = process.exit
      process.exit = code => {
        assert.deepEqual(calls, ['http', 'realtime', '/processes/shutdown', 'stop'])
        console.log('cleanup-finished-before-exit')
        originalExit(code)
      }
      registerShutdownHandlers({httpServer:{close() { calls.push('http') }}})
      process.emit('SIGTERM')
      await Bun.sleep(500)
      throw Error('Expected shutdown')
    `], { cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 15_000 })
    assert.equal(result.status, cleanupFails ? 1 : 0, result.stderr)
    assert.match(result.stdout, /cleanup-finished-before-exit/)
  })
}
