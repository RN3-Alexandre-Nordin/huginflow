import { existsSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

export async function resolve(specifier, context, nextResolve) {
  if (isBuiltin(specifier) || specifier.startsWith('node:') || specifier.startsWith('file:')) {
    return nextResolve(specifier, context)
  }
  let candidate = specifier
  if (specifier.startsWith('@/')) candidate = join(root, 'src', specifier.slice(2))
  else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    candidate = join(dirname(fileURLToPath(context.parentURL)), specifier)
  } else {
    return nextResolve(specifier, context)
  }
  const options = [candidate, `${candidate}.ts`, `${candidate}.tsx`, join(candidate, 'index.ts')]
  const found = options.find((item) => existsSync(item))
  if (!found) return nextResolve(specifier, context)
  return nextResolve(pathToFileURL(found).href, context)
}
