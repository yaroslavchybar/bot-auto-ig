import './env.js'
import './shared/sentry.js'

import { captureConsole } from './logs/console.js'
import { registerShutdownHandlers } from './automation/shutdown.js'
import { pruneOldCloakBrowsers } from './browser/cloakCache.js'
import logger, { logOperation, addLogContext } from './shared/logger.js'
import { automationsReconcileInterrupted } from './shared/convexClient.js'
import { startRuntime, stopRuntime, runtimeRequest } from './shared/runtime.js'
import { createWorkerServer } from './worker/server.js'
import { interestCommands } from './automation/interests.js'

captureConsole()
const server = createWorkerServer(interestCommands())
const PORT = process.env.WORKER_PORT || 3005

const STARTUP_RETRY_ATTEMPTS = 10
const STARTUP_RETRY_DELAY_MS = 3000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function retryStartup<T>(step: () => Promise<T>, label: string): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= STARTUP_RETRY_ATTEMPTS; attempt++) {
    try {
      return await step()
    } catch (err) {
      lastError = err
      if (attempt === STARTUP_RETRY_ATTEMPTS) break
      logger.info({ event: 'startup.retry', attempt, step: label, error: err })
      await sleep(STARTUP_RETRY_DELAY_MS)
    }
  }
  throw lastError
}

async function startServer(): Promise<void> {
  return logOperation('server.startup', { port: PORT }, async () => {
    if (process.env.WORKER_ROLE === 'commands') {
      await listen()
      return
    }
    registerShutdownHandlers({ httpServer: server })

    await startRuntime()
    const prunedBinaries = pruneOldCloakBrowsers()
    addLogContext({ prunedBinaryCount: prunedBinaries.length })
    if (prunedBinaries.length > 0) {
      logger.info({
        event: 'index.pruned_superseded_cloak_browser_binaries',
        pruned: prunedBinaries,
        message: 'Pruned superseded Cloak browser binaries',
      })
    }
    await retryStartup(
      () => runtimeRequest('/profiles/maintenance', { method: 'POST', body: '{}' }),
      'profile maintenance',
    )

    await retryStartup(() => automationsReconcileInterrupted(), 'automation reconcile')

    const reconciled = await runtimeRequest<{ cleared: number; errors: string[] }>(
      '/profiles/reconcile',
      { method: 'POST', body: '{}' },
    )
    addLogContext({
      reconciledProfileCount: reconciled.cleared,
      reconciliationErrorCount: reconciled.errors.length,
    })
    if (reconciled.cleared > 0) {
      logger.info({
        event: 'index.cleared_stale_running_status_for',
        cleared: reconciled.cleared,
        message: 'Cleared stale running status for profile(s)',
      })
    }
    if (reconciled.errors.length > 0) {
      for (const err of reconciled.errors) {
        logger.error({
          event: 'index.reconciliation_error',
          error: err,
          message: 'Reconciliation error',
          outcome: 'error',
        })
      }
    }

    if (process.env.WORKER_ROLE !== 'bootstrap') await listen()
    await runtimeRequest('/coordination/start', { method: 'POST', body: '{}' })
  })
}

async function listen() {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(Number(PORT), '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
}

startServer().then(() => {
  if (process.env.WORKER_ROLE === 'bootstrap') process.exit(0)
}).catch(async () => {
  await stopRuntime()
  process.exit(1)
})
