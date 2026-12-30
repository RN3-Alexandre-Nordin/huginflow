import { getMyProfile } from '@/lib/auth/getMyProfile'
import { getEmpresaAddons } from '@/lib/addons/entitlements'
import {
  podeConfigurarDashboards,
  type DashPerfilSessao,
} from '@/lib/dashboard/configuracao'
import { createClient } from '@/utils/supabase/server'

export type ContextoAdminDashboard =
  | { error: string }
  | {
      supabase: Awaited<ReturnType<typeof createClient>>
      perfil: DashPerfilSessao
      empresaId: string
    }

export async function contextoAdminDashboard(): Promise<ContextoAdminDashboard> {
  const me = await getMyProfile()
  if (!me?.empresa_id || !podeConfigurarDashboards(me)) {
    return { error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  const supabase = await createClient()
  const { data: empresa, error: empresaError } = await supabase
    .from('empresas')
    .select('ativo')
    .eq('id', me.empresa_id)
    .maybeSingle()

  if (empresaError || empresa?.ativo !== true) {
    return { error: 'Empresa inativa.' }
  }

  const empresaId = String(me.empresa_id)
  const addons = await getEmpresaAddons(empresaId, supabase)
  const perfil: DashPerfilSessao = {
    empresa_id: empresaId,
    role_global: me.role_global,
    ativo: me.ativo,
    grupos_acesso: me.grupos_acesso,
    addons,
  }

  if (!podeConfigurarDashboards(perfil)) {
    return { error: 'Configuração disponível apenas ao administrador da empresa.' }
  }

  return { supabase, perfil, empresaId }
}

export async function listarFamiliasDashboard(
  supabase: Awaited<ReturnType<typeof createClient>>,
  empresaId: string,
  familiaIdsSelecionadas: readonly string[] = [],
) {
  const { data, error } = await supabase
    .from('cad_sku_familias')
    .select('id, codigo, nome, ativo')
    .eq('empresa_id', empresaId)
    .order('ordem')
    .order('nome')
    .limit(200)

  if (error) return []

  const selecionadas = new Set(familiaIdsSelecionadas)
  return (data ?? [])
    .filter((item) => item.ativo === true || selecionadas.has(String(item.id)))
    .map((item) => ({
      id: String(item.id),
      codigo: String(item.codigo ?? ''),
      nome: String(item.nome ?? ''),
      ativo: item.ativo === true,
    }))
}
