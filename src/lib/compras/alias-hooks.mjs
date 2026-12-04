import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const srcRoot = path.resolve(import.meta.dirname, '../..')
const shims = path.join(import.meta.dirname, 'test-shims')

const redirecionamentos = {
  'next/cache': path.join(shims, 'next-cache.mjs'),
  '@/app/(app)/cockpit/actions': path.join(shims, 'perfil.mjs'),
  '@/lib/addons/entitlements': path.join(shims, 'entitlements.mjs'),
  '@/utils/permissions': path.join(shims, 'permissions.mjs'),
  '@/utils/supabase/server': path.join(shims, 'supabase-server.mjs'),
  '@/lib/compras/espelhar-funil': path.join(shims, 'espelhar-funil.mjs'),
}

function comExtensao(abs) {
  if (path.extname(abs)) return abs
  for (const ext of ['.ts', '.tsx', '.mjs', '.js']) {
    if (existsSync(abs + ext)) return abs + ext
  }
  return abs
}

export async function resolve(specifier, context, nextResolve) {
  if (redirecionamentos[specifier]) {
    return nextResolve(pathToFileURL(redirecionamentos[specifier]).href, context)
  }
  if (specifier.startsWith('@/')) {
    const abs = comExtensao(path.join(srcRoot, specifier.slice(2)))
    return nextResolve(pathToFileURL(abs).href, context)
  }
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !/\.(mjs|cjs|js|ts|tsx|json|node)$/.test(specifier)
  ) {
    return nextResolve(`${specifier}.ts`, context)
  }
  return nextResolve(specifier, context)
}
