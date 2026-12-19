import Link from 'next/link'
import { Package } from 'lucide-react'

export type ModalidadeRecebimento = {
  href: string
  label: string
}

export default function ReceberAcesso({
  modalidades,
  aparencia,
}: {
  modalidades: ModalidadeRecebimento[]
  aparencia: 'icone' | 'botao'
}) {
  if (!modalidades.length) return null
  if (modalidades.length === 1) {
    const modalidade = modalidades[0]!
    if (aparencia === 'icone') {
      return (
        <Link
          href={modalidade.href}
          title="Receber"
          aria-label={`Receber: ${modalidade.label}`}
          className="rounded-lg p-2 text-gray-400 hover:bg-[#ffffff08] hover:text-emerald-400"
        >
          <Package className="h-4 w-4" />
        </Link>
      )
    }
    return (
      <Link
        href={modalidade.href}
        className="rounded-xl bg-emerald-600/80 px-3 py-2 text-sm font-semibold text-white"
      >
        Receber
      </Link>
    )
  }

  const painel = (
    <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-[#ffffff14] bg-[#161616] p-1 shadow-xl">
      {modalidades.map((modalidade) => (
        <Link
          key={modalidade.href}
          href={modalidade.href}
          className="block rounded-lg px-3 py-2 text-sm text-gray-200 hover:bg-[#ffffff08]"
        >
          {modalidade.label}
        </Link>
      ))}
    </div>
  )

  if (aparencia === 'icone') {
    return (
      <details className="relative">
        <summary
          title="Receber"
          aria-label="Receber"
          className="cursor-pointer list-none rounded-lg p-2 text-gray-400 hover:bg-[#ffffff08] hover:text-emerald-400 [&::-webkit-details-marker]:hidden"
        >
          <Package className="h-4 w-4" />
        </summary>
        {painel}
      </details>
    )
  }

  return (
    <details className="relative">
      <summary className="cursor-pointer list-none rounded-xl bg-emerald-600/80 px-3 py-2 text-sm font-semibold text-white [&::-webkit-details-marker]:hidden">
        Receber
      </summary>
      {painel}
    </details>
  )
}
