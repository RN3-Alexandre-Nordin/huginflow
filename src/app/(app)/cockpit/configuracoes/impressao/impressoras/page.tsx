import Link from 'next/link'
import { Edit, Lock, Plus, Printer } from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import DebouncedSearchBox from '@/components/DebouncedSearchBox'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'

export const metadata = { title: 'Impressoras | HuginFlow' }

const PAGE_SIZE = 50
const COLUNAS =
  'id, codigo, nome, modelo, classe, conexao, mac_bluetooth, numero_serie, local_estoque_id, ativo'

function sanitizeSearchTerm(raw: string) {
  return raw.replace(/[%_,.()]/g, ' ').trim().slice(0, 80)
}

const CLASSE: Record<string, string> = { portatil: 'Portátil', mesa: 'Mesa' }
const CONEXAO: Record<string, string> = { bluetooth: 'Bluetooth', usb: 'USB', rede: 'Rede' }

export default async function ImpressorasPage(props: {
  searchParams: Promise<{ q?: string; page?: string }>
}) {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id) {
    return <AcessoNegado />
  }

  const admin = createAdminClient()
  const { data: empresa } = await admin.from('empresas').select('ativo').eq('id', me.empresa_id).maybeSingle()
  if (empresa?.ativo !== true) return <AcessoNegado />

  const searchParams = await props.searchParams
  const q = typeof searchParams.q === 'string' ? searchParams.q : ''
  const term = sanitizeSearchTerm(q)
  const page = Math.max(1, Number(searchParams.page) || 1)
  const from = (page - 1) * PAGE_SIZE
  const to = from + PAGE_SIZE - 1

  let query = admin
    .from('zpa_impressoras')
    .select(COLUNAS, { count: 'exact' })
    .eq('empresa_id', me.empresa_id)
    .order('codigo', { ascending: true })
    .range(from, to)

  if (term) {
    query = query.or(
      `codigo.ilike.%${term}%,nome.ilike.%${term}%,modelo.ilike.%${term}%,mac_bluetooth.ilike.%${term}%,numero_serie.ilike.%${term}%`,
    )
  }

  const { data: impressoras, count, error } = await query
  const rows = impressoras ?? []
  const localIds = [...new Set(rows.map((row) => row.local_estoque_id).filter(Boolean))] as string[]
  const { data: locais } = localIds.length
    ? await admin.from('cad_locais_estoque').select('id, codigo, nome').eq('empresa_id', me.empresa_id).in('id', localIds)
    : { data: [] as { id: string; codigo: string; nome: string }[] }

  const localPorId = new Map((locais ?? []).map((local) => [local.id, local]))
  const total = count ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6 pb-20 font-sans">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Printer className="h-5 w-5 text-[#2BAADF]" />
            Impressoras
          </h1>
          <p className="mt-0.5 text-xs text-gray-400">Cadastro das impressoras desta empresa. A situação operacional ainda não é monitorada.</p>
          <nav className="mt-3 flex gap-2" aria-label="Gestão de impressão">
            <Link
              href="/cockpit/configuracoes/impressao/estacoes"
              className="rounded-lg border border-transparent px-3 py-1 text-xs font-semibold text-gray-400 hover:text-white"
            >
              Estações
            </Link>
            <span className="rounded-lg border border-[#2BAADF]/25 bg-[#2BAADF]/10 px-3 py-1 text-xs font-semibold text-[#2BAADF]">
              Impressoras
            </span>
          </nav>
        </div>
        <Link
          href="/cockpit/configuracoes/impressao/impressoras/novo"
          className="inline-flex shrink-0 items-center gap-2 self-start rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white transition-all hover:shadow-[0_4px_24px_rgba(43,170,223,0.35)] sm:self-auto"
        >
          <Plus className="h-4 w-4" /> Nova impressora
        </Link>
      </div>

      <div className="flex items-center gap-4 rounded-xl border border-[#ffffff0a] bg-[#111111] p-4 shadow-lg">
        <DebouncedSearchBox initialQuery={q} placeholder="Buscar por código, nome, modelo, MAC ou série..." />
        {q && (
          <Link href="/cockpit/configuracoes/impressao/impressoras" className="text-xs font-bold uppercase tracking-wider text-[#2BAADF] hover:text-white">
            Limpar
          </Link>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        {error ? (
          <p className="px-6 py-16 text-center text-sm text-red-300">Não foi possível carregar as impressoras.</p>
        ) : rows.length === 0 ? (
          <div className="py-24 text-center">
            <Printer className="mx-auto mb-6 h-16 w-16 text-gray-700 opacity-20" />
            <p className="text-xl font-bold text-white">
              {q ? 'Nenhuma impressora encontrada com estes termos.' : 'Nenhuma impressora cadastrada ainda.'}
            </p>
          </div>
        ) : (
          <div className="min-h-[300px] overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-300">
              <thead className="border-b border-[#ffffff0a] bg-[#ffffff02] text-[10px] font-bold uppercase tracking-widest text-gray-500">
                <tr>
                  <th className="px-6 py-4">Código / Nome</th>
                  <th className="px-6 py-4">Modelo</th>
                  <th className="px-6 py-4">Classe</th>
                  <th className="px-6 py-4">Conexão</th>
                  <th className="px-6 py-4">MAC Bluetooth</th>
                  <th className="px-6 py-4">Local</th>
                  <th className="px-6 py-4">Cadastro</th>
                  <th className="px-6 py-4">Monitoramento</th>
                  <th className="px-6 py-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ffffff0a]">
                {rows.map((row) => {
                  const local = row.local_estoque_id ? localPorId.get(row.local_estoque_id) : null
                  return (
                    <tr key={row.id} className="border-l-2 border-transparent transition-all hover:border-[#2BAADF] hover:bg-[#ffffff03]">
                      <td className="px-6 py-4">
                        <div className="font-mono text-xs font-bold text-[#2BAADF]">{row.codigo}</div>
                        <div className="mt-0.5 text-sm font-semibold text-white">{row.nome}</div>
                      </td>
                      <td className="px-6 py-4 text-xs">{row.modelo || '—'}</td>
                      <td className="px-6 py-4 text-xs">{CLASSE[row.classe] || row.classe}</td>
                      <td className="px-6 py-4 text-xs">{CONEXAO[row.conexao] || row.conexao}</td>
                      <td className="px-6 py-4 font-mono text-xs">{row.mac_bluetooth || '—'}</td>
                      <td className="px-6 py-4 text-xs text-gray-400">{local ? `${local.codigo} — ${local.nome}` : '—'}</td>
                      <td className="px-6 py-4">
                        <span className={row.ativo ? 'text-emerald-400' : 'text-gray-500'}>{row.ativo ? 'Ativa' : 'Inativa'}</span>
                      </td>
                      <td className="px-6 py-4 text-xs text-gray-400">Não monitorada</td>
                      <td className="px-6 py-4 text-right">
                        <Link
                          href={`/cockpit/configuracoes/impressao/impressoras/${row.id}/editar`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#2BAADF] hover:text-white"
                        >
                          <Edit className="h-3.5 w-3.5" /> Editar
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm text-gray-400">
          <span>
            Página {page} de {pages}
          </span>
          {page > 1 && (
            <Link className="text-[#2BAADF]" href={hrefPagina(q, page - 1)}>
              Anterior
            </Link>
          )}
          {page < pages && (
            <Link className="text-[#2BAADF]" href={hrefPagina(q, page + 1)}>
              Próxima
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

function hrefPagina(q: string, page: number) {
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  if (page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/cockpit/configuracoes/impressao/impressoras?${query}` : '/cockpit/configuracoes/impressao/impressoras'
}

function AcessoNegado() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10">
        <Lock className="h-10 w-10 text-red-500" />
      </div>
      <h2 className="mb-2 text-3xl font-extrabold tracking-tight text-white">Acesso interditado</h2>
      <p className="mx-auto mb-8 max-w-md text-lg text-gray-400">
        Somente o administrador desta empresa pode cadastrar impressoras.
      </p>
      <BackTextButton className="rounded-xl border border-[#ffffff10] bg-[#ffffff05] px-6 py-3 font-semibold text-white transition-all hover:bg-[#ffffff10]">
        Voltar ao início
      </BackTextButton>
    </div>
  )
}
