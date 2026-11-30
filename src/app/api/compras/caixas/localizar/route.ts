import { NextResponse } from 'next/server'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { normalizarCodigoCaixa } from '@/lib/compras/caixas-atlas.mjs'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'

/** Pesquisa global de caixa física. A empresa vem da sessão, nunca da query. */
export async function GET(request: Request) {
  const me = await getMyProfile()
  if (!me?.empresa_id) {
    return NextResponse.json({ error: 'Sessão sem empresa.' }, { status: 401 })
  }
  const isSuper = me.role_global === 'superadmin'
  if (!isSuper && !(await empresaHasAddon(me.empresa_id, 'compras'))) {
    return NextResponse.json({ error: 'Addon Compras não está ativo nesta empresa.' }, { status: 403 })
  }
  if (
    !isSuper &&
    !hasPermission(me, 'compras_pedidos', 'view') &&
    !hasPermission(me, 'compras_conferencia', 'view')
  ) {
    return NextResponse.json({ error: 'Sem permissão para pesquisar caixas.' }, { status: 403 })
  }

  const codigo = normalizarCodigoCaixa(new URL(request.url).searchParams.get('codigo'))
  if (!codigo) {
    return NextResponse.json({ error: 'Informe o código da caixa.' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('com_caixas')
    .select('id, pedido_id, codigo')
    .eq('empresa_id', me.empresa_id)
    .eq('codigo', codigo)
    .limit(2)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data?.length) {
    return NextResponse.json(
      { error: `Nenhuma caixa ${codigo} nesta empresa.` },
      { status: 404 },
    )
  }
  if (data.length > 1) {
    return NextResponse.json(
      { error: `O código ${codigo} está em mais de um pedido. A pesquisa não escolheu um deles.` },
      { status: 409 },
    )
  }

  return NextResponse.json({
    pedidoId: data[0].pedido_id,
    caixaId: data[0].id,
    codigo: data[0].codigo,
  })
}
