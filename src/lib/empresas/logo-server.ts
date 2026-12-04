import 'server-only'

import { createAdminClient } from '@/utils/supabase/admin'
import { hasPermission } from '@/utils/permissions'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import {
  EMPRESA_LOGO_BUCKET,
  canManageEmpresaLogo,
  canViewEmpresaLogo,
  loadEmpresaLogoBytes,
  persistEmpresaLogo,
  type EmpresaLogoMime,
} from '@/lib/empresas/logo'

const SIGNED_URL_SECONDS = 60 * 60

export async function applyEmpresaLogoFromForm(
  empresaId: string,
  formData: FormData,
  opts?: { justCreated?: boolean; bytes?: Uint8Array | null },
) {
  const me = await getMyProfile()
  const hasEdit = hasPermission(me, 'empresas', 'edit')
  if (!canManageEmpresaLogo(me ?? {}, empresaId, hasEdit, {
    justCreated: opts?.justCreated,
    hasCreate: hasPermission(me, 'empresas', 'create'),
  })) {
    return { error: 'Sem permissão para alterar o logotipo desta empresa.' as const }
  }

  const remove = formData.get('logo_remove') === '1'
  const bytes = opts?.bytes ?? null
  if (!bytes && !remove) return { logoPath: undefined as string | null | undefined }

  const admin = createAdminClient()
  const { data: row, error: readError } = await admin
    .from('empresas')
    .select('id, logo_path')
    .eq('id', empresaId)
    .maybeSingle()

  if (readError || !row) {
    return { error: 'Empresa não encontrada.' as const }
  }

  const result = await persistEmpresaLogo({
    empresaId,
    previousPath: row.logo_path ?? null,
    bytes,
    remove,
    storage: {
      upload: async (path, body, mime) => {
        const blob = new Blob([Buffer.from(body)], { type: mime })
        const { error } = await admin.storage.from(EMPRESA_LOGO_BUCKET).upload(path, blob, {
          contentType: mime,
          upsert: false,
        })
        return { error: error?.message }
      },
      remove: async (paths) => {
        const { error } = await admin.storage.from(EMPRESA_LOGO_BUCKET).remove(paths)
        return { error: error?.message }
      },
      updatePath: async (path) => {
        const { data, error } = await admin
          .from('empresas')
          .update({ logo_path: path })
          .eq('id', empresaId)
          .select('logo_path')
          .maybeSingle()
        if (error) return { error: error.message }
        if (!data || (data.logo_path ?? null) !== path) {
          return { error: 'O logotipo não foi gravado na empresa.' }
        }
        return {}
      },
    },
  })

  if (result.error) return { error: result.error }
  return { logoPath: result.logoPath, warning: result.warning }
}

export async function getEmpresaLogoSignedUrl(empresaId: string, logoPath: string | null | undefined) {
  if (!logoPath) return null
  const me = await getMyProfile()
  if (!canViewEmpresaLogo(me ?? {}, empresaId, hasPermission(me, 'empresas', 'view'))) {
    return null
  }
  const admin = createAdminClient()
  const { data, error } = await admin.storage.from(EMPRESA_LOGO_BUCKET).createSignedUrl(logoPath, SIGNED_URL_SECONDS)
  if (error || !data?.signedUrl) return null
  return data.signedUrl
}

export async function getEmpresaLogoBytes(empresaId: string) {
  const me = await getMyProfile()
  if (!canViewEmpresaLogo(me ?? {}, empresaId, hasPermission(me, 'empresas', 'view'))) {
    return { ok: false as const, error: 'Sem permissão para visualizar o logotipo desta empresa.' }
  }
  const admin = createAdminClient()
  const { data: row, error } = await admin
    .from('empresas')
    .select('logo_path')
    .eq('id', empresaId)
    .maybeSingle()
  if (error || !row) return { ok: false as const, error: 'Empresa não encontrada.' }

  return loadEmpresaLogoBytes({
    empresaId,
    logoPath: row.logo_path ?? null,
    download: async (path) => {
      const { data, error: downloadError } = await admin.storage.from(EMPRESA_LOGO_BUCKET).download(path)
      if (downloadError || !data) return { error: downloadError?.message ?? 'Falha ao baixar o logotipo.' }
      return { bytes: new Uint8Array(await data.arrayBuffer()) }
    },
  })
}

export type { EmpresaLogoMime }
