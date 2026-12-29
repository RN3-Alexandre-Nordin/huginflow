import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { Plus, Link2, Edit, Trash2, Lock } from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import DebouncedSearchBox from '@/components/DebouncedSearchBox'
import SkuAreaNav from '@/components/skus/SkuAreaNav'
import { deleteSkuDepara } from './actions'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { hasPermission } from '@/utils/permissions'

export const metadata = { title: 'De-para SKU | HuginFlow' }

function sanitizeSearchTerm(raw: string) {
  return raw.replace(/[%_,.()]/g, ' ').trim().slice(0, 80)
}

export default async function SkuDeparaPage(props: {
  searchParams: Promise<{ q?: string; page?: string }>
}) {
  const me = await getMyProfile()
  if (!hasPermission(me, 'skus', 'view')) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <Lock className="mb-4 h-10 w-10 text-red-500" />
        <p className="text-white font-bold text-xl">Sem permissão para de-para de SKU.</p>
        <BackTextButton className="mt-6 text-[#2BAADF]">Voltar</BackTextButton>
      </div>
    )
  }

  const canCreate = hasPermission(me, 'skus', 'create') || hasPermission(me, 'skus', 'edit')
  const canEdit = hasPermission(me, 'skus', 'edit')
  const canDelete = hasPermission(me, 'skus', 'delete') || canEdit

  const searchParams = await props.searchParams
  const q = typeof searchParams.q === 'string' ? searchParams.q : ''
  const term = sanitizeSearchTerm(q).toLowerCase()
  const page = Math.max(1, Number(searchParams.page) || 1)
  const pageSize = 50
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  const supabase = await createClient()
  let listError: string | null = null
  type Row = {
    id: string
    codigo_parceiro: string
    ativo: boolean
    sku: { codigo?: string; nome?: string } | null
    pessoa: { nome?: string } | null
  }
  let rows: Row[] = []

  const empresaId = me?.empresa_id
  if (me?.role_global !== 'superadmin' && !empresaId) {
    listError = 'Não foi possível identificar a empresa do usuário.'
  } else {
    let skuIds: string[] = []
    let pessoaIds: string[] = []
    if (term) {
      const quoted = `"%${term.replace(/"/g, '')}%"`
      let skuQ = supabase.from('cad_skus').select('id').or(`codigo.ilike.${quoted},nome.ilike.${quoted}`).limit(200)
      let pessoaQ = supabase
        .from('crm_leads')
        .select('id')
        .or(`nome.ilike.${quoted},codigo_externo.ilike.${quoted}`)
        .limit(200)
      if (me?.role_global !== 'superadmin' && empresaId) {
        skuQ = skuQ.eq('empresa_id', empresaId)
        pessoaQ = pessoaQ.eq('empresa_id', empresaId)
      }
      const [skuMatch, pessoaMatch] = await Promise.all([skuQ, pessoaQ])
      if (skuMatch.error || pessoaMatch.error) {
        listError = 'Não foi possível pesquisar os de-paras.'
      } else {
        skuIds = (skuMatch.data ?? []).map((row) => row.id)
        pessoaIds = (pessoaMatch.data ?? []).map((row) => row.id)
      }
    }

    if (!listError) {
      let query = supabase
        .from('cad_sku_depara')
        .select('id, sku_id, pessoa_id, codigo_parceiro, ativo')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)

      if (me?.role_global !== 'superadmin' && empresaId) {
        query = query.eq('empresa_id', empresaId)
      }

      if (term) {
        const quoted = `"%${term.replace(/"/g, '')}%"`
        const filters = [
          `codigo_parceiro.ilike.${quoted}`,
          `observacao.ilike.${quoted}`,
        ]
        if (skuIds.length) filters.push(`sku_id.in.(${skuIds.join(',')})`)
        if (pessoaIds.length) filters.push(`pessoa_id.in.(${pessoaIds.join(',')})`)
        query = query.or(filters.join(','))
      }

      const { data, error } = await query
      if (error) {
        listError = 'Não foi possível carregar os de-paras.'
      } else {
        const pageRows = data ?? []
        const pageSkuIds = [...new Set(pageRows.map((row) => row.sku_id))]
        const pagePessoaIds = [...new Set(pageRows.map((row) => row.pessoa_id))]
        const [skusRes, pessoasRes] = await Promise.all([
          pageSkuIds.length
            ? supabase.from('cad_skus').select('id, codigo, nome').in('id', pageSkuIds)
            : Promise.resolve({ data: [], error: null }),
          pagePessoaIds.length
            ? supabase.from('crm_leads').select('id, nome').in('id', pagePessoaIds)
            : Promise.resolve({ data: [], error: null }),
        ])
        if (skusRes.error || pessoasRes.error) {
          listError = 'Não foi possível carregar SKU e fornecedor dos de-paras.'
        } else {
          const skus = new Map((skusRes.data ?? []).map((sku) => [sku.id, sku]))
          const pessoas = new Map((pessoasRes.data ?? []).map((pessoa) => [pessoa.id, pessoa]))
          rows = pageRows.map((row) => ({
            id: row.id,
            codigo_parceiro: row.codigo_parceiro,
            ativo: row.ativo,
            sku: skus.get(row.sku_id) ?? null,
            pessoa: pessoas.get(row.pessoa_id) ?? null,
          }))
        }
      }
    }
  }

  const hasNext = !listError && rows.length === pageSize
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (nextPage > 1) params.set('page', String(nextPage))
    const qs = params.toString()
    return qs ? `/cockpit/cadastros/sku-depara?${qs}` : '/cockpit/cadastros/sku-depara'
  }

  return (
    <div data-testid="sku-depara-page" className="space-y-6 pb-20">
      <SkuAreaNav />
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-gray-400">
          Mapeia SKU Hugin ↔ pessoa ↔ código do cliente ou fornecedor.
        </p>
        {canCreate && (
          <Link
            href="/cockpit/cadastros/sku-depara/novo"
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-5 py-2.5 text-sm font-semibold text-white"
          >
            <Plus className="h-4 w-4" /> Cadastro em lista
          </Link>
        )}
      </div>

      <div className="flex items-center gap-4 rounded-xl border border-[#ffffff0a] bg-[#111111] p-4 shadow-lg">
        <DebouncedSearchBox
          initialQuery={q}
          placeholder="Buscar por SKU, fornecedor, cód. do fornecedor ou cód. parceiro..."
        />
        {q && (
          <Link
            href="/cockpit/cadastros/sku-depara"
            className="text-xs font-bold uppercase tracking-wider text-[#2BAADF] transition-colors hover:text-white"
          >
            Limpar
          </Link>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111] shadow-2xl">
        {listError ? (
          <div className="py-20 text-center">
            <Link2 className="mx-auto mb-4 h-12 w-12 text-red-500/40" />
            <p className="text-white font-bold">{listError}</p>
            <p className="mt-2 text-sm text-gray-500">A consulta falhou. Os cadastros não foram alterados.</p>
          </div>
        ) : !rows.length ? (
          <div className="py-20 text-center">
            <Link2 className="mx-auto mb-4 h-12 w-12 text-gray-700 opacity-30" />
            <p className="text-white font-bold">
              {q ? 'Nenhum de-para encontrado.' : 'Nenhum de-para cadastrado.'}
            </p>
            {canCreate && !q && (
              <Link
                href="/cockpit/cadastros/sku-depara/novo"
                className="mt-6 inline-flex items-center gap-2 text-[#2BAADF] hover:text-white font-semibold"
              >
                Abrir cadastro em lista <Plus className="h-4 w-4" />
              </Link>
            )}
          </div>
        ) : (
          <table className="w-full text-left text-sm text-gray-300">
            <thead className="border-b border-[#ffffff0a] text-[10px] font-bold uppercase tracking-widest text-gray-500">
              <tr>
                <th className="px-6 py-4">SKU Hugin</th>
                <th className="px-6 py-4">Pessoa</th>
                <th className="px-6 py-4">Cód. parceiro</th>
                <th className="px-6 py-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ffffff0a]">
              {rows.map((row) => {
                return (
                  <tr key={row.id} className="group hover:bg-[#ffffff03]">
                    <td className="px-6 py-4">
                      <div className="font-mono text-[11px] font-bold text-[#2BAADF]">
                        {row.sku?.codigo}
                      </div>
                      <div className="text-white font-semibold">{row.sku?.nome}</div>
                    </td>
                    <td className="px-6 py-4">{row.pessoa?.nome || '—'}</td>
                    <td className="px-6 py-4">
                      <span className="font-mono text-xs text-white">{row.codigo_parceiro}</span>
                      {!row.ativo && (
                        <span className="ml-2 text-[9px] font-bold uppercase text-red-400">
                          inativo
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                        {canEdit && (
                          <Link
                            href={`/cockpit/cadastros/sku-depara/${row.id}/editar`}
                            className="rounded-xl p-2.5 text-gray-400 hover:bg-[#ffffff10] hover:text-white"
                          >
                            <Edit className="h-4 w-4" />
                          </Link>
                        )}
                        {canDelete && (
                          <form action={deleteSkuDepara}>
                            <input type="hidden" name="id" value={row.id} />
                            <button
                              type="submit"
                              className="rounded-xl p-2.5 text-red-500/60 hover:bg-red-400/10 hover:text-red-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {!listError && (page > 1 || hasNext) && (
          <div className="flex items-center justify-between border-t border-[#ffffff0a] px-6 py-3 text-xs text-gray-500">
            <span>
              {rows.length ? `${from + 1}–${from + rows.length}` : 'Sem mais registros'}
            </span>
            <div className="flex gap-3">
              {page > 1 && (
                <Link href={pageHref(page - 1)} className="font-semibold text-[#2BAADF] hover:text-white">
                  Anterior
                </Link>
              )}
              {hasNext && (
                <Link href={pageHref(page + 1)} className="font-semibold text-[#2BAADF] hover:text-white">
                  Próxima
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
