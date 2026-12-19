import { NextResponse } from 'next/server'
import {
  buscarCadastroEstoque,
  ESTRATEGIA_SKU_OTIMIZADA,
  type ClienteBusca,
} from '@/lib/estoque/buscar-cadastro'
import { LOCAL_MIN_CHARS, SKU_MIN_CHARS, termoLivre } from '@/lib/estoque/busca-cadastro.mjs'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

export const dynamic = 'force-dynamic'

/** Autocomplete de SKU e local. A empresa vem da sessão, nunca da query. */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Sessão expirada. Entre novamente para pesquisar.' }, { status: 401 })
  }

  const { data: me } = await supabase
    .from('usuarios')
    .select('empresa_id, role_global, ativo, grupos_acesso(is_admin, permissoes)')
    .eq('auth_user_id', user.id)
    .maybeSingle()

  if (!me?.empresa_id || me.ativo === false) {
    return NextResponse.json({ error: 'Sessão expirada. Entre novamente para pesquisar.' }, { status: 401 })
  }

  const grupo = Array.isArray(me.grupos_acesso) ? me.grupos_acesso[0] : me.grupos_acesso
  const perfil = { role_global: me.role_global, grupos_acesso: grupo ?? null }
  const isSuperAdmin = me.role_global === 'superadmin'
  const canView =
    isSuperAdmin ||
    hasPermission(perfil, 'estoque_relatorios', 'view') ||
    hasPermission(perfil, 'estoque', 'view')
  if (!canView) {
    return NextResponse.json({ error: 'Sem permissão para pesquisar o cadastro de estoque.' }, { status: 403 })
  }

  const params = new URL(request.url).searchParams
  const tipo = params.get('tipo') === 'local' ? 'local' : params.get('tipo') === 'sku' ? 'sku' : null
  const termo = termoLivre(params.get('q') ?? '')
  if (!tipo) {
    return NextResponse.json({ error: 'Informe o tipo da pesquisa.' }, { status: 400 })
  }

  const minimo = tipo === 'sku' ? SKU_MIN_CHARS : LOCAL_MIN_CHARS
  if (termo.length < minimo) {
    return NextResponse.json({ itens: [] })
  }

  const estrategia =
    tipo === 'sku' && params.get('estrategia') === ESTRATEGIA_SKU_OTIMIZADA
      ? ESTRATEGIA_SKU_OTIMIZADA
      : 'padrao'

  const resultado = await buscarCadastroEstoque(supabase as unknown as ClienteBusca, {
    empresaId: me.empresa_id,
    tipo,
    termo,
    estrategia,
  })
  if (resultado.error) {
    return NextResponse.json({ error: resultado.error }, { status: 500 })
  }
  return NextResponse.json({ itens: resultado.itens })
}
