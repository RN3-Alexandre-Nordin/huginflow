import Link from 'next/link'
import { Lock } from 'lucide-react'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import BackTextButton from '@/components/BackTextButton'
import { empresaHasAddon } from '@/lib/addons/entitlements'
import { hasPermission } from '@/utils/permissions'
import PesquisarCaixaForm from './PesquisarCaixaForm'

export const metadata = { title: 'Pesquisar caixa | HuginFlow' }

export default async function PesquisarCaixaPage() {
  const me = await getMyProfile()
  const isSuper = me?.role_global === 'superadmin'
  const permitido =
    !!me &&
    (isSuper ||
      (me.empresa_id &&
        (await empresaHasAddon(me.empresa_id, 'compras')) &&
        (hasPermission(me, 'compras_pedidos', 'view') ||
          hasPermission(me, 'compras_conferencia', 'view'))))

  if (!permitido) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <Lock className="mb-4 h-10 w-10 text-red-500" />
        <h2 className="text-2xl font-semibold text-white">Acesso interditado</h2>
        <BackTextButton className="mt-6 text-sm text-[#2BAADF]">Voltar</BackTextButton>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <p className="text-xs uppercase tracking-widest text-gray-500">Compras</p>
        <h1 className="text-xl font-semibold text-white">Pesquisar caixa</h1>
        <p className="mt-1 text-sm text-gray-500">
          Bipar o código impresso na caixa. O leitor envia o código e a tecla Enter.
        </p>
      </div>
      <div className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-5 sm:p-6">
        <PesquisarCaixaForm />
      </div>
      <Link href="/cockpit/compras/pedidos" className="inline-block text-sm text-[#2BAADF]">
        Voltar aos pedidos
      </Link>
    </div>
  )
}
