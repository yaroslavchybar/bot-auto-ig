import path from 'node:path'
import dotenv from 'dotenv'
import { resolveProjectRoot } from './shared/utils.js'

dotenv.config({ path: path.join(resolveProjectRoot(import.meta.url), '.env.local'), quiet: true })
