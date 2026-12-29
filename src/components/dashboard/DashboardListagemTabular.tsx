import Link from 'next/link'
import { AlertCircle, Loader2 } from 'lucide-react'

const ROTULOS_COLUNA: Record<string, string> = {
  pipeline: 'Funil',
  etapa: 'Etapa',
  atrasados: 'Atrasados',
  finalizados: 'Finalizados',
  valor_finalizado: 'Valor finalizado',
  valor_medio: 'Valor médio',
  dias_medios: 'Dias médios',
  dias_mediana: 'Mediana (dias)',
  cards_fallback_finalizacao: 'Fallback de data',
  de_etapa: 'De',
  para_etapa: 'Para',
  movimentacoes: 'Movimentações',
  cards: 'Cards',
  valor_bruto: 'Valor bruto',
  probabilidade: 'Probabilidade %',
  valor_ponderado: 'Ponderado',
  valor_aberto: 'Valor aberto',
  responsavel: 'Responsável',
  contato: 'Contato',
  canal: 'Canal',
  status: 'Status',
  tempo_aberto_seg: 'Tempo em aberto',
  dia_semana: 'Dia',
  hora: 'Hora',
  mensagens: 'Mensagens',
  conversas: 'Conversas',
  encerradas_coorte: 'Encerradas da coorte',
  tipo_canal: 'Tipo',
}

const COLUNAS_COM04 = [
  { chave: 'numero', label: 'Pedido' },
  { chave: 'fornecedor', label: 'Fornecedor' },
  { chave: 'previsao_chegada', label: 'Previsão' },
  { chave: 'situacao', label: 'Situação' },
] as const

function formatDateBr(value: unknown): string {
  if (typeof value !== 'string' || !value) return 'Sem previsão'
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return value
  return `${day}/${month}/${year}`
}

function situacaoClass(situacao: string): string {
  if (situacao === 'Atrasado') return 'text-red-400 bg-red-500/10'
  if (situacao === 'Hoje') return 'text-amber-400 bg-amber-500/10'
  if (situacao === 'Previsto') return 'text-[#2BAADF] bg-[#2BAADF]/10'
  return 'text-gray-400 bg-[#ffffff08]'
}

function colunasDe(codigo: string, registros: readonly Record<string, unknown>[]) {
  if (codigo === 'COM-04') {
    return COLUNAS_COM04
  }
  const chaves = Object.keys(registros[0] ?? {}).filter(
    (chave) =>
      !chave.endsWith('_id') &&
      chave !== 'opened_at' &&
      chave !== 'dow' &&
      chave !== 'last_message' &&
      chave !== 'conteudo' &&
      chave !== 'mensagem' &&
      chave !== 'content',
  )
  return chaves.map((chave) => ({ chave, label: ROTULOS_COLUNA[chave] ?? chave }))
}

function celula(chave: string, valor: unknown) {
  if (chave === 'previsao_chegada') return formatDateBr(valor)
  if (valor == null || valor === '') return '—'
  if (chave === 'cards_fallback_finalizacao') {
    const quantidade = Number(valor)
    if (!Number.isFinite(quantidade) || quantidade <= 0) return 'Não'
    return `${quantidade} com fallback legado`
  }
  if (chave === 'tempo_aberto_seg') {
    const segundos = Number(valor)
    if (!Number.isFinite(segundos) || segundos < 0) return '—'
    const horas = Math.floor(segundos / 3600)
    const minutos = Math.floor((segundos % 3600) / 60)
    if (horas > 0) return `${horas} h ${minutos} min`
    return `${minutos} min`
  }
  return String(valor)
}

export default function DashboardListagemTabular({
  codigo,
  nome,
  estado,
  registros,
  hrefsRegistro,
  hrefGeral,
  error,
  limiteRegistros,
  carregando,
}: {
  codigo: string
  nome: string
  estado: 'ok' | 'vazio' | 'erro' | 'indisponivel' | 'carregando'
  registros?: readonly Record<string, unknown>[]
  hrefsRegistro?: readonly (string | null)[]
  hrefGeral?: string | null
  error?: string
  limiteRegistros?: number | null
  carregando?: boolean
}) {
  return (
    <section
      data-testid={`dashboard-lista-${codigo}`}
      className="rounded-2xl border border-[#ffffff0a] bg-[#111111] p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-white">{nome}</h3>
        {hrefGeral && estado === 'ok' && (
          <Link href={hrefGeral} className="text-xs font-medium text-[#2BAADF] hover:underline">
            Ver registros
          </Link>
        )}
      </div>

      {carregando || estado === 'carregando' ? (
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando listagem...
        </div>
      ) : estado === 'erro' || estado === 'indisponivel' ? (
        <div className="text-red-300">
          <p className="flex items-center gap-2 text-sm font-bold">
            <AlertCircle className="h-4 w-4" />
            Não foi possível carregar a listagem.
          </p>
          {error && <p className="mt-2 text-xs text-red-200/80">{error}</p>}
        </div>
      ) : estado === 'vazio' || !registros?.length ? (
        <p data-testid={`dashboard-lista-vazia-${codigo}`} className="text-sm text-gray-500">
          Nenhum registro para exibir.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-gray-500">
                {colunasDe(codigo, registros).map((coluna) => (
                  <th key={coluna.chave} className="pb-3 font-bold">
                    {coluna.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {registros.map((registro, index) => {
                const href = hrefsRegistro?.[index]
                return (
                  <tr key={String(registro.sessao_id ?? registro.pedido_id ?? registro.numero ?? index)} className="border-t border-[#ffffff0a]">
                    {colunasDe(codigo, registros).map((coluna, colunaIndex) => {
                      const valor = celula(coluna.chave, registro[coluna.chave])
                      return (
                        <td key={coluna.chave} className="py-3 text-gray-300">
                          {colunaIndex === 0 && href ? (
                            <Link href={href} className="font-semibold text-white hover:text-orange-400">
                              {valor}
                            </Link>
                          ) : coluna.chave === 'situacao' ? (
                            <span className={`rounded px-2 py-1 text-[11px] font-bold ${situacaoClass(String(registro.situacao ?? ''))}`}>
                              {valor}
                            </span>
                          ) : (
                            valor
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {limiteRegistros != null && (
            <p className="mt-3 text-[11px] text-gray-600">Exibindo até {limiteRegistros} registros.</p>
          )}
        </div>
      )}
    </section>
  )
}
