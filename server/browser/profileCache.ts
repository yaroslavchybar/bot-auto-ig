import logger from '../shared/logger.js'
import fs from 'node:fs/promises'
import path from 'node:path'

export const DISK_CACHE_BYTES = 128 * 1024 * 1024

const CACHE_DIRS = [
  'Default/Cache',
  'Default/Code Cache',
  'Default/GPUCache',
  'Default/Media Cache',
  'ShaderCache',
  'GrShaderCache',
  'GraphiteDawnCache',
]

export async function pruneProfileCache(profileDir: string): Promise<void> {
  const root = await fs.realpath(profileDir)
  for (const relative of CACHE_DIRS) {
    try {
      const target = path.resolve(root, relative)
      const resolved = await fs.realpath(target)
      if (resolved !== target || !resolved.startsWith(`${root}${path.sep}`)) continue
      await fs.rm(target, { recursive: true, force: true })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') continue
      logger.error({ event: 'browser.cache_prune', path: relative, code })
    }
  }
}
