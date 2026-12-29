import Link from 'next/link'
import { AlertCircle, Loader2 } from 'lucide-react'
import type { DashboardFormatoValor, DashboardSinalizacao } from '@/lib/dashboard/types'
import { formatBRL } from '@/lib/finance/format'

const SINAL_CLASS: Record<DashboardSinalizacao, string> = {
  neutro: 'border-[#ffffff0a]',
  verde: 'border-emerald-500/40',
  amarelo: 'border-amber-500/40',
  vermelho: 'border-red-500/40',
}

const SINAL_TEXTO: Record<DashboardSinalizacao, string> = {
  neutro: 'text-gray-500',
  verde: 'text-emerald-300',
  amarelo: 'text-amber-300',
  vermelho: 'text-red-300',
}

export default function DashboardCardNumerico({
  codigo,
  nome,
  descricao,
  estado,
  valor,
  formatoValor,
  error,
  href,
  carregando,
  sinalizacao,
  sinalizacaoTexto,
}: {
  codigo: string
  nome: string
  descricao: string
  estado: 'ok' | 'vazio' | 'erro' | 'indisponivel' | 'carregando'
  valor?: number
  formatoValor?: DashboardFormatoValor
  error?: string
  href?: string | null
  carregando?: boolean
  sinalizacao?: DashboardSinalizacao
  sinalizacaoTexto?: string
}) {
  const sinal = estado === 'ok' ? (sinalizacao ?? 'neutro') : 'neutro'
  const textoSinal =
    estado === 'ok'
      ? (sinalizacaoTexto ?? (sinal === 'neutro' ? 'Sem meta configurada' : ''))
      : estado === 'erro' || estado === 'indisponivel'
        ? 'Sem avaliação'
        : null

  const conteudo = (
    <>
      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">{codigo}</p>
      {carregando || estado === 'carregando' ? (
        <div className="mt-4 flex items-center gap-2 text-gray-400">
          <Loader2 className="h-5 w-5 animate-spin" />
          Carregando...
        </div>
      ) : estado === 'erro' || estado === 'indisponivel' ? (
        <div className="mt-4 text-red-300">
          <p className="flex items-center gap-2 text-sm font-bold">
            <AlertCircle className="h-4 w-4" />
            Não foi possível carregar o indicador.
          </p>
          {error && <p className="mt-2 text-xs text-red-200/80">{error}</p>}
          <p className="mt-2 text-xs text-gray-500">Sem avaliação</p>
        </div>
      ) : estado === 'vazio' ? (
        <p data-testid={`dashboard-card-vazio-${codigo}`} className="mt-4 text-sm text-gray-500">
          {error || 'Sem amostra válida no período.'}
        </p>
      ) : (
        <>
          <p data-testid={`dashboard-card-${codigo}`} className="mt-4 text-3xl font-black text-white">
            {formatoValor === 'moeda' && typeof valor === 'number'
              ? formatBRL(valor)
              : formatoValor === 'decimal' && typeof valor === 'number'
                ? valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
                : valor}
          </p>
          <p className="mt-1 text-sm font-medium text-gray-500">{nome}</p>
          <p className="mt-1 text-[11px] text-gray-600">{descricao}</p>
          {textoSinal && (
            <p
              data-testid={`dashboard-card-sinal-${codigo}`}
              className={`mt-3 text-xs font-semibold ${SINAL_TEXTO[sinal]}`}
            >
              {textoSinal}
            </p>
          )}
        </>
      )}
    </>
  )

  const className = `rounded-2xl border bg-[#111111] p-5 shadow-sm hover:border-orange-500/30 transition-colors ${SINAL_CLASS[sinal]}`

  if (href && estado === 'ok' && !carregando) {
    return (
      <Link href={href} className={className} data-testid={`dashboard-card-link-${codigo}`}>
        {conteudo}
      </Link>
    )
  }

  return (
    <div className={className} data-testid={`dashboard-card-wrap-${codigo}`}>
      {conteudo}
    </div>
  )
}
