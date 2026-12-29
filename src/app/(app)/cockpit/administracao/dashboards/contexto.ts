import { getMyProfile } from '@/lib/auth/getMyProfile'
import { getEmpresaAddons } from '@/lib/addons/entitlements'
import {
  podeConfigurarDashboards,
  type DashPerfilSessao,
} from '@/lib/dashboard/configuracao'
import { createClient } from '@/utils/supabase/server'

export async function contextoAdminDashboard() {
  const me = await getMyProfile()
  if (!me?.empresa_id || !podeConfigurarDashboards(me)) {
    return { error: 'Configuração disponível apenas ao administrador da empresa.' as const }
  }

  const supabase = await createClient()
  const { data: empresa, error: empresaError } = await supabase
    .from('empresas')
    .select('ativo')
    .eq('id', me.empresa_id)
    .maybeSingle()

  if (empresaError || empresa?.ativo !== true) {
    return { error: 'Empresa inativa.' as const }
  }

  const addons = await getEmpresaAddons(me.empresa_id, supabase)
  const perfil: DashPerfilSessao = {
    empresa_id: me.empresa_id,
    role_global: me.role_global,
    ativo: me.ativo,
    grupos_acesso: me.grupos_acesso,
    addons,
  }

  if (!podeConfigurarDashboards(perfil)) {
    return { error: 'Configuração disponível apenas ao administrador da empresa.' as const }
  }

  return { supabase, perfil, empresaId: me.empresa_id }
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
