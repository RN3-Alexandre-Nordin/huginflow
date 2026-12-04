import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  EMPRESA_LOGO_MAX_BYTES,
  buildLogoPath,
  canManageEmpresaLogo,
  canViewEmpresaLogo,
  inspectLogoFile,
  loadEmpresaLogoBytes,
  logoPathBelongsToEmpresa,
  persistEmpresaLogo,
  type LogoStoragePort,
} from './logo.ts'

const EMPRESA = '11111111-1111-1111-1111-111111111111'
const OUTRA = '22222222-2222-2222-2222-222222222222'

function jpeg(valid = true): Uint8Array {
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, valid ? 0xff : 0x00, valid ? 0xd9 : 0x00])
  return bytes
}

function png(valid = true): Uint8Array {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]
  const iend = valid
    ? [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
    : [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]
  return Uint8Array.from([...signature, ...ihdr, ...iend])
}

function memoryStorage(initial: string | null) {
  const files = new Set<string>()
  let logoPath = initial
  const calls: string[] = []
  if (initial) files.add(initial)
  const storage: LogoStoragePort = {
    async upload(path) {
      calls.push(`upload:${path}`)
      files.add(path)
      return {}
    },
    async remove(paths) {
      calls.push(`remove:${paths.join(',')}`)
      for (const path of paths) files.delete(path)
      return {}
    },
    async updatePath(path) {
      calls.push(`path:${path}`)
      logoPath = path
      return {}
    },
  }
  return {
    storage,
    calls,
    files,
    path: () => logoPath,
  }
}

describe('logotipo da empresa', () => {
  it('aceita cadastro sem arquivo', async () => {
    const mem = memoryStorage(null)
    const cadastro = { nome: 'Atlas', cnpj: '00' }
    const result = await persistEmpresaLogo({
      empresaId: EMPRESA,
      previousPath: null,
      bytes: null,
      remove: false,
      storage: mem.storage,
    })
    assert.equal(result.logoPath, null)
    assert.equal(result.error, undefined)
    assert.deepEqual(cadastro, { nome: 'Atlas', cnpj: '00' })
    assert.deepEqual(mem.calls, [])
  })

  it('aceita JPG e PNG válidos', () => {
    assert.equal(inspectLogoFile(jpeg()).ok, true)
    assert.equal(inspectLogoFile(png()).ok, true)
  })

  it('rejeita arquivo acima de 2 MB', () => {
    const big = new Uint8Array(EMPRESA_LOGO_MAX_BYTES + 1)
    big.set([0xff, 0xd8, 0xff], 0)
    const result = inspectLogoFile(big)
    assert.equal(result.ok, false)
  })

  it('rejeita formato não permitido', () => {
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    assert.equal(inspectLogoFile(gif).ok, false)
    assert.equal(inspectLogoFile(svg).ok, false)
  })

  it('rejeita arquivo inválido ou corrompido', () => {
    assert.equal(inspectLogoFile(jpeg(false)).ok, false)
    assert.equal(inspectLogoFile(png(false)).ok, false)
  })

  it('substitui o logotipo e só então remove o anterior', async () => {
    const previous = buildLogoPath(EMPRESA, 'png', 'old')
    const mem = memoryStorage(previous)
    const result = await persistEmpresaLogo({
      empresaId: EMPRESA,
      previousPath: previous,
      bytes: jpeg(),
      remove: false,
      fileId: 'new',
      storage: mem.storage,
    })
    const next = buildLogoPath(EMPRESA, 'jpg', 'new')
    assert.equal(result.logoPath, next)
    assert.deepEqual(mem.calls, [`upload:${next}`, `path:${next}`, `remove:${previous}`])
    assert.equal(mem.files.has(previous), false)
    assert.equal(mem.files.has(next), true)
  })

  it('preserva o logotipo anterior quando a atualização falha', async () => {
    const previous = buildLogoPath(EMPRESA, 'jpg', 'old')
    const mem = memoryStorage(previous)
    mem.storage.updatePath = async () => ({ error: 'falha no banco' })
    const result = await persistEmpresaLogo({
      empresaId: EMPRESA,
      previousPath: previous,
      bytes: png(),
      remove: false,
      fileId: 'new',
      storage: mem.storage,
    })
    const orphan = buildLogoPath(EMPRESA, 'png', 'new')
    assert.equal(result.error, 'falha no banco')
    assert.equal(result.logoPath, previous)
    assert.equal(mem.path(), previous)
    assert.equal(mem.files.has(orphan), false)
    assert.equal(mem.files.has(previous), true)
  })

  it('remove a referência e o arquivo', async () => {
    const previous = buildLogoPath(EMPRESA, 'png', 'old')
    const mem = memoryStorage(previous)
    const result = await persistEmpresaLogo({
      empresaId: EMPRESA,
      previousPath: previous,
      bytes: null,
      remove: true,
      storage: mem.storage,
    })
    assert.equal(result.logoPath, null)
    assert.equal(mem.files.has(previous), false)
    assert.deepEqual(mem.calls[0], 'path:null')
  })

  it('recupera bytes do logotipo e o caso sem imagem', async () => {
    const path = buildLogoPath(EMPRESA, 'png', 'logo')
    const bytes = png()
    const found = await loadEmpresaLogoBytes({
      empresaId: EMPRESA,
      logoPath: path,
      download: async () => ({ bytes }),
    })
    assert.equal(found.ok, true)
    if (found.ok && found.logo) assert.equal(found.logo.mime, 'image/png')

    const empty = await loadEmpresaLogoBytes({
      empresaId: EMPRESA,
      logoPath: null,
      download: async () => ({ error: 'não deveria baixar' }),
    })
    assert.deepEqual(empty, { ok: true, logo: null })
  })

  it('bloqueia caminho de outra empresa', async () => {
    const path = buildLogoPath(OUTRA, 'jpg', 'logo')
    assert.equal(logoPathBelongsToEmpresa(path, EMPRESA), false)
    const result = await loadEmpresaLogoBytes({
      empresaId: EMPRESA,
      logoPath: path,
      download: async () => ({ bytes: jpeg() }),
    })
    assert.equal(result.ok, false)
  })

  it('bloqueia alteração e leitura sem permissão ou de outro tenant', () => {
    const operador = { role_global: 'user', empresa_id: EMPRESA }
    assert.equal(canManageEmpresaLogo(operador, EMPRESA, false), false)
    assert.equal(canManageEmpresaLogo(operador, OUTRA, true), false)
    assert.equal(canViewEmpresaLogo(operador, OUTRA, true), false)
    assert.equal(canManageEmpresaLogo(operador, EMPRESA, true), true)
    assert.equal(canManageEmpresaLogo({ role_global: 'superadmin', empresa_id: null }, OUTRA, false), true)
  })
})
