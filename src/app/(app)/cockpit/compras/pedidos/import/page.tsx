import Link from 'next/link'
import { Lock } from 'lucide-react'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import BackTextButton from '@/components/BackTextButton'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import {
  PLANILHA_PEDIDO_MODELO_PADRAO,
  modeloPlanilhaPedido,
} from '@/lib/compras/planilha-pedido-modelos'
import { hasPermission } from '@/utils/permissions'
import { createClient } from '@/utils/supabase/server'
import ImportPedidosForm from './ImportPedidosForm'

export const metadata = { title: 'Importar pedidos | HuginFlow' }

export default async function ImportPedidosPage() {
  const me = await getMyProfile()
  const isSuper = me?.role_global === 'superadmin'
  const permitido =
    !!me &&
    (isSuper ||
      (me.empresa_id &&
        (await empresaHasAddon(me.empresa_id, 'compras')) &&
        hasPermission(me, 'compras_pedidos', 'create')))

  if (!permitido) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <Lock className="mb-4 h-10 w-10 text-red-500" />
        <h2 className="text-2xl font-semibold text-white">Acesso interditado</h2>
        <BackTextButton className="mt-6 text-sm text-[#2BAADF]">Voltar</BackTextButton>
      </div>
    )
  }

  const supabase = await createClient()
  const { data: cfg } = await supabase
    .from('com_config')
    .select('planilha_pedido_modelo')
    .eq('empresa_id', me!.empresa_id)
    .maybeSingle()
  const modelo =
    modeloPlanilhaPedido(cfg?.planilha_pedido_modelo) ||
    modeloPlanilhaPedido(PLANILHA_PEDIDO_MODELO_PADRAO)!

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white">Importar pedidos</h1>
          <p className="text-sm text-gray-500">
            Modelo definido em Compras → Configuração: {modelo.label}.
          </p>
        </div>
        <Link href="/cockpit/compras/pedidos" className="text-sm text-[#2BAADF]">
          Voltar
        </Link>
      </div>
      <ImportPedidosForm
        modeloCodigo={modelo.codigo}
        modeloLabel={modelo.label}
        modeloHint={modelo.hint}
      />
    </div>
  )
}
