import Link from 'next/link'
import type { DashHomeOpcao } from '@/lib/dashboard/home'

export default function DashboardHomeSelector({
  opcoes,
  selecionado,
}: {
  opcoes: DashHomeOpcao[]
  selecionado: string
}) {
  if (opcoes.length < 2) return null

  return (
    <div className="mb-6 space-y-2">
      <div
        role="tablist"
        aria-label="Dashboard da home"
        className="inline-flex flex-wrap gap-1 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-1"
      >
        {opcoes.map((opcao) => {
          const ativo = opcao.id === selecionado
          return (
            <Link
              key={opcao.id}
              href={`/cockpit?dashboard=${opcao.id}`}
              role="tab"
              aria-selected={ativo}
              data-testid={`dashboard-home-${opcao.id}`}
              className={`rounded-lg px-4 py-2 text-[11px] font-bold uppercase tracking-wider transition-all ${
                ativo ? 'bg-orange-500 text-white shadow-lg' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              {opcao.nome}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
