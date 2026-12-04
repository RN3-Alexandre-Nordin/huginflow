import Link from 'next/link'

export default function PesquisarCaixa() {
  return (
    <Link
      href="/cockpit/compras/pedidos/pesquisar-caixa"
      className="rounded-xl border border-[#ffffff14] px-4 py-2 text-sm font-semibold text-gray-300"
    >
      Pesquisar caixa
    </Link>
  )
}
