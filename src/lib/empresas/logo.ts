export const EMPRESA_LOGO_BUCKET = 'empresa-assets'
export const EMPRESA_LOGO_MAX_BYTES = 2 * 1024 * 1024

export type EmpresaLogoMime = 'image/jpeg' | 'image/png'
export type EmpresaLogoExt = 'jpg' | 'png'

export type EmpresaLogoActor = {
  role_global?: string | null
  empresa_id?: string | null
}

export type InspectedLogo =
  | { ok: true; mime: EmpresaLogoMime; ext: EmpresaLogoExt }
  | { ok: false; error: string }

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function inspectLogoFile(bytes: Uint8Array): InspectedLogo {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Selecione um arquivo de imagem.' }
  }
  if (bytes.byteLength > EMPRESA_LOGO_MAX_BYTES) {
    return { ok: false, error: 'O logotipo deve ter no máximo 2 MB.' }
  }
  if (looksLikeSvg(bytes)) {
    return { ok: false, error: 'Formato não permitido. Use JPG, JPEG ou PNG.' }
  }
  if (isJpeg(bytes)) {
    if (!hasJpegEnd(bytes)) {
      return { ok: false, error: 'Arquivo JPEG inválido ou corrompido.' }
    }
    return { ok: true, mime: 'image/jpeg', ext: 'jpg' }
  }
  if (isPng(bytes)) {
    if (!hasPngEnd(bytes)) {
      return { ok: false, error: 'Arquivo PNG inválido ou corrompido.' }
    }
    return { ok: true, mime: 'image/png', ext: 'png' }
  }
  return { ok: false, error: 'Formato não permitido. Use JPG, JPEG ou PNG.' }
}

export function buildLogoPath(empresaId: string, ext: EmpresaLogoExt, fileId: string): string {
  return `${empresaId}/logo/${fileId}.${ext}`
}

export function logoPathBelongsToEmpresa(path: string, empresaId: string): boolean {
  const prefix = `${empresaId}/logo/`
  if (!path.startsWith(prefix)) return false
  const rest = path.slice(prefix.length)
  return rest.length > 0 && !rest.includes('/') && !rest.includes('..')
}

export function canManageEmpresaLogo(
  actor: EmpresaLogoActor,
  empresaId: string,
  hasEdit: boolean,
  opts?: { justCreated?: boolean; hasCreate?: boolean },
): boolean {
  if (!empresaId) return false
  if (actor.role_global === 'superadmin') return true
  if (opts?.justCreated && opts.hasCreate) return true
  return hasEdit && !!actor.empresa_id && actor.empresa_id === empresaId
}

export function canViewEmpresaLogo(actor: EmpresaLogoActor, empresaId: string, hasView: boolean): boolean {
  if (!empresaId) return false
  if (actor.role_global === 'superadmin') return true
  return hasView && !!actor.empresa_id && actor.empresa_id === empresaId
}

export type LogoStoragePort = {
  upload: (path: string, bytes: Uint8Array, mime: EmpresaLogoMime) => Promise<{ error?: string }>
  remove: (paths: string[]) => Promise<{ error?: string }>
  updatePath: (path: string | null) => Promise<{ error?: string }>
}

export type PersistLogoResult = {
  error?: string
  logoPath: string | null
  warning?: string
}

export async function persistEmpresaLogo(input: {
  empresaId: string
  previousPath: string | null
  bytes: Uint8Array | null
  remove: boolean
  fileId?: string
  storage: LogoStoragePort
}): Promise<PersistLogoResult> {
  const previous = input.previousPath
  if (input.bytes) {
    const inspected = inspectLogoFile(input.bytes)
    if (!inspected.ok) return { error: inspected.error, logoPath: previous }
    const fileId = input.fileId ?? crypto.randomUUID()
    const nextPath = buildLogoPath(input.empresaId, inspected.ext, fileId)
    const uploaded = await input.storage.upload(nextPath, input.bytes, inspected.mime)
    if (uploaded.error) {
      return { error: uploaded.error, logoPath: previous }
    }
    const updated = await input.storage.updatePath(nextPath)
    if (updated.error) {
      const cleaned = await input.storage.remove([nextPath])
      return {
        error: updated.error,
        logoPath: previous,
        warning: cleaned.error ? 'Falha ao remover arquivo órfão.' : undefined,
      }
    }
    if (previous && previous !== nextPath) {
      const removed = await input.storage.remove([previous])
      if (removed.error) {
        return { logoPath: nextPath, warning: 'Logotipo atualizado, mas o arquivo anterior não pôde ser removido.' }
      }
    }
    return { logoPath: nextPath }
  }

  if (input.remove) {
    const updated = await input.storage.updatePath(null)
    if (updated.error) return { error: updated.error, logoPath: previous }
    if (previous) {
      const removed = await input.storage.remove([previous])
      if (removed.error) {
        return { logoPath: null, warning: 'Referência removida, mas o arquivo não pôde ser excluído do armazenamento.' }
      }
    }
    return { logoPath: null }
  }

  return { logoPath: previous }
}

export async function loadEmpresaLogoBytes(input: {
  empresaId: string
  logoPath: string | null
  download: (path: string) => Promise<{ bytes?: Uint8Array; error?: string }>
}): Promise<
  | { ok: true; logo: null }
  | { ok: true; logo: { bytes: Uint8Array; mime: EmpresaLogoMime; path: string } }
  | { ok: false; error: string }
> {
  if (!input.logoPath) return { ok: true, logo: null }
  if (!logoPathBelongsToEmpresa(input.logoPath, input.empresaId)) {
    return { ok: false, error: 'Caminho de logotipo incompatível com a empresa.' }
  }
  const downloaded = await input.download(input.logoPath)
  if (downloaded.error || !downloaded.bytes) {
    return { ok: false, error: downloaded.error ?? 'Não foi possível recuperar o logotipo.' }
  }
  const inspected = inspectLogoFile(downloaded.bytes)
  if (!inspected.ok) return { ok: false, error: inspected.error }
  return {
    ok: true,
    logo: { bytes: downloaded.bytes, mime: inspected.mime, path: input.logoPath },
  }
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.slice(0, 256)).trimStart().toLowerCase()
  return head.startsWith('<svg') || head.startsWith('<?xml')
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

function hasJpegEnd(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG.length + 12) return false
  return PNG.every((b, i) => bytes[i] === b)
}

function hasPngEnd(bytes: Uint8Array): boolean {
  const iend = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
  if (bytes.length < iend.length) return false
  const start = bytes.length - iend.length
  return iend.every((b, i) => bytes[start + i] === b)
}
