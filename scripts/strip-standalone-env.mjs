/**
 * Remove arquivos .env que o Next tenha copiado para .next/standalone.
 * Não mexe em server.js, no carimbo nem em outros arquivos do pacote.
 */
import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(process.cwd(), '.next', 'standalone')

function walk(dir) {
  let removed = 0
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      removed += walk(path)
      continue
    }
    if (name === '.env' || name.startsWith('.env.')) {
      rmSync(path)
      removed += 1
    }
  }
  return removed
}

const removed = walk(root)
process.stdout.write(`[standalone] arquivos .env removidos: ${removed}\n`)
