import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { Boxes, BookOpen, Lock, Building2, MapPin, Layers } from 'lucide-react'
import BackTextButton from '@/components/BackTextButton'
import EstoqueAreaNav from '@/components/estoque/EstoqueAreaNav'
import EstoquePagination from '@/components/estoque/EstoquePagination'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { hasPermission } from '@/utils/permissions'
import { estoqueRange, parseEstoquePage } from '@/lib/estoque/listagem'
import { BUSCA_LIMITE, filtroCodigosSku, filtroNomeSku, ordenarPorCodigo } from '@/lib/estoque/busca-cadastro.mjs'
import { EstoqueBuscaCampo } from '../busca-campo'
import { saldosCamposPendentes } from '@/lib/estoque/saldos-criterios.mjs'

export const metadata = { title: 'Posição de Saldos | HuginFlow' }

type VisaoProprio = 'por_local' | 'total'

interface PageProps {
  searchParams: Promise<{
    aba?: string
    local_id?: string
    visao?: string
    page?: string
    sku_id?: string
    sku_q?: string
    consultar?: string
  }>
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type SkuCandidato = {
  id: string
  codigo: string
  nome: string
  codigo_barras: string | null
}

type BuscaLocal = { id: string; codigo: string; nome: string }

type LoteEmbed = {
  id?: string
  numero_lote?: string
  data_validade?: string | null
} | null

type SaldoProprioRow = {
  id: string
  local_id: string
  quantidade: number
  lote_produto_id: string | null
  cad_skus: {
    id: string
    codigo: string
    nome: string
    unidade_estoque: string
  } | null
  cad_locais_estoque: {
    id: string
    codigo: string
    nome: string
    temporario?: boolean | null
  } | null
  est_lotes_produto: LoteEmbed | LoteEmbed[] | null
}

function unwrapLote(
  raw: LoteEmbed | LoteEmbed[] | null | undefined
): { numero_lote: string; data_validade: string | null } | null {
  if (!raw) return null
  const lote = Array.isArray(raw) ? raw[0] : raw
  if (!lote?.numero_lote) return null
  return {
    numero_lote: lote.numero_lote,
    data_validade: lote.data_validade ?? null,
  }
}

function formatValidadeBr(iso: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return iso
  return `${d}/${m}/${y}`
}

type SaldoConsolidadoRow = {
  sku_id: string
  sku_codigo: string
  sku_nome: string
  unidade_estoque: string
  quantidade: number
}

export default async function EstoqueSaldosPage({ searchParams }: PageProps) {
  const me = await getMyProfile()
  const isSuperAdmin = me?.role_global === 'superadmin'

  const canView =
    isSuperAdmin ||
    hasPermission(me, 'estoque_relatorios', 'view') ||
    hasPermission(me, 'estoque', 'view')

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center animate-in fade-in duration-700">
        <div className="w-20 h-20 rounded-full bg-red-500/10 flex items-center justify-center mb-6 border border-red-500/20">
          <Lock className="w-10 h-10 text-red-500" />
        </div>
        <h2 className="text-3xl font-extrabold text-white mb-2 tracking-tight">Acesso Interditado</h2>
        <p className="text-gray-400 max-w-md mx-auto mb-8 text-lg">
          Seu grupo de acesso não possui permissão para visualizar saldos de estoque.
        </p>
        <BackTextButton className="px-6 py-3 bg-[#ffffff05] hover:bg-[#ffffff10] border border-[#ffffff10] rounded-xl text-white font-semibold transition-all">
          Voltar ao Início
        </BackTextButton>
      </div>
    )
  }

  const {
    aba = 'proprio',
    local_id,
    visao: visaoParam,
    page: pageParam,
    sku_id,
    sku_q,
    consultar: consultarParam,
  } = await searchParams
  const visao: VisaoProprio = visaoParam === 'total' ? 'total' : 'por_local'
  const { page, from, to, pageSize } = estoqueRange(parseEstoquePage(pageParam))
  const empresaId = me?.empresa_id ?? ''
  const skuBusca = (sku_q ?? '').trim()
  const skuIdUrl = UUID_RE.test(sku_id ?? '') ? (sku_id as string) : ''
  const supabase = await createClient()
  const hoje = new Date()
  const hojeIso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`
  const em30Iso = (() => {
    const d = new Date(hoje)
    d.setDate(d.getDate() + 30)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()

  let skuResolvido: SkuCandidato | null = null
  let skuCandidatos: SkuCandidato[] = []
  let avisoProduto: string | null = null

  if (skuBusca) {
    if (!empresaId) {
      avisoProduto = 'Empresa da sessão não identificada. A pesquisa de produto foi interrompida.'
    } else {
      const filtroCodigo = filtroCodigosSku(skuBusca)
      const filtroNome = filtroNomeSku(skuBusca)
      const { data: exatos, error: erroExato } = filtroCodigo
        ? await supabase
            .from('cad_skus')
            .select('id, codigo, nome, codigo_barras')
            .eq('empresa_id', empresaId)
            .or(filtroCodigo)
            .order('codigo')
            .limit(BUSCA_LIMITE)
        : { data: [], error: null }
      if (erroExato) {
        avisoProduto = erroExato.message
      } else {
        let lista = ordenarPorCodigo((exatos ?? []) as SkuCandidato[], skuBusca)
        if (lista.length === 0 && filtroNome) {
          const { data: parciais, error: erroParcial } = await supabase
            .from('cad_skus')
            .select('id, codigo, nome, codigo_barras')
            .eq('empresa_id', empresaId)
            .ilike('nome', filtroNome)
            .order('codigo')
            .limit(BUSCA_LIMITE)
          if (erroParcial) avisoProduto = erroParcial.message
          else lista = (parciais ?? []) as SkuCandidato[]
        }
        if (!avisoProduto && lista.length === 1) skuResolvido = lista[0]
        else if (!avisoProduto && lista.length > 1) {
          skuCandidatos = lista
          avisoProduto = 'Mais de um produto encontrado. Escolha o SKU.'
        } else if (!avisoProduto) {
          avisoProduto = 'Nenhum produto encontrado para esse código, código de barras ou descrição.'
        }
      }
    }
  } else if (skuIdUrl && empresaId) {
    const { data: skuRow, error: erroSku } = await supabase
      .from('cad_skus')
      .select('id, codigo, nome, codigo_barras')
      .eq('empresa_id', empresaId)
      .eq('id', skuIdUrl)
      .maybeSingle()
    if (erroSku) avisoProduto = erroSku.message
    else if (skuRow) skuResolvido = skuRow as SkuCandidato
    else avisoProduto = 'Nenhum produto encontrado nesta empresa.'
  }

  if (skuBusca && skuResolvido && skuCandidatos.length === 0) {
    const destino = new URLSearchParams()
    destino.set('aba', aba)
    destino.set('visao', visao)
    destino.set('sku_id', skuResolvido.id)
    if (aba === 'proprio' && visao === 'por_local' && local_id) destino.set('local_id', local_id)
    redirect(`/cockpit/estoque/saldos?${destino.toString()}`)
  }

  const localInformado = (local_id ?? '').trim()
  const localUuid = UUID_RE.test(localInformado) ? localInformado : ''
  let localSelecionado: BuscaLocal | null = null
  if (localUuid && empresaId) {
    const { data: localRow } = await supabase
      .from('cad_locais_estoque')
      .select('id, codigo, nome')
      .eq('empresa_id', empresaId)
      .eq('id', localUuid)
      .maybeSingle()
    if (localRow) localSelecionado = localRow
  }
  const localDaEmpresa = Boolean(localSelecionado)
  const consultaPorLocal = aba === 'proprio' && visao === 'por_local'
  const pendencias = saldosCamposPendentes({
    aba,
    visao,
    skuId: skuResolvido?.id ?? '',
    skuTexto: skuBusca,
    localId: localUuid,
    localDaEmpresa,
  })
  const localAlheio = consultaPorLocal && Boolean(localInformado) && !localDaEmpresa
  const criteriosConsulta = pendencias.consultar && !localAlheio

  const querConsultar = consultarParam === '1'
  const produtoPendente = Boolean(skuBusca && !skuResolvido)
  let motivoBloqueio: 'local_alheio' | 'criterio' | null = null
  if (querConsultar && !produtoPendente) {
    if (localAlheio) motivoBloqueio = 'local_alheio'
    else if (!empresaId || !criteriosConsulta) motivoBloqueio = 'criterio'
  }
  const erroProduto = querConsultar && !localAlheio ? pendencias.produto : ''
  const erroLocal = querConsultar && !localAlheio ? pendencias.local : ''

  const consultarSaldo =
    querConsultar && !motivoBloqueio && !produtoPendente && Boolean(empresaId) && criteriosConsulta

  let saldosProprios: SaldoProprioRow[] = []
  let saldosConsolidados: SaldoConsolidadoRow[] = []
  let totalRows = 0
  let consultaErro: string | null = null

  let saldosTerceiros: Array<{
    quantidade: number
    cad_skus: { id: string; codigo: string; nome: string; unidade_estoque: string } | null
    crm_leads: { id: string; nome: string; documento: string | null } | null
  }> = []

  if (consultarSaldo) {
    const skuId = skuResolvido?.id
    if (aba === 'proprio' && visao === 'total' && skuId) {
      const { data, count, error: consErr } = await supabase
        .from('est_vw_saldos_consolidados')
        .select('sku_id, sku_codigo, sku_nome, unidade_estoque, quantidade', {
          count: 'exact',
        })
        .eq('empresa_id', empresaId)
        .eq('sku_id', skuId)
        .order('quantidade', { ascending: false })
        .range(from, to)
      if (consErr) consultaErro = consErr.message
      else {
        saldosConsolidados = (data as SaldoConsolidadoRow[]) || []
        totalRows = count ?? saldosConsolidados.length
      }
    } else if (aba === 'proprio') {
      let query = supabase
        .from('est_saldos')
        .select(
          `
          id,
          local_id,
          quantidade,
          lote_produto_id,
          cad_skus (id, codigo, nome, unidade_estoque),
          cad_locais_estoque (id, codigo, nome, temporario),
          est_lotes_produto(id, numero_lote, data_validade)
        `,
          { count: 'exact' },
        )
        .eq('empresa_id', empresaId)

      if (skuId) query = query.eq('sku_id', skuId)
      if (localDaEmpresa) query = query.eq('local_id', localUuid)
      query = query.order('quantidade', { ascending: false }).range(from, to)

      const { data, count, error } = await query
      if (error) {
        consultaErro = error.message
      } else {
        saldosProprios = ((data as unknown as SaldoProprioRow[]) || []).sort((a, b) => {
          const ca = a.cad_locais_estoque?.codigo || ''
          const cb = b.cad_locais_estoque?.codigo || ''
          if (ca !== cb) return ca.localeCompare(cb)
          const skuCmp = (a.cad_skus?.codigo || '').localeCompare(b.cad_skus?.codigo || '')
          if (skuCmp !== 0) return skuCmp
          const la = unwrapLote(a.est_lotes_produto)?.numero_lote || ''
          const lb = unwrapLote(b.est_lotes_produto)?.numero_lote || ''
          return la.localeCompare(lb)
        })
        totalRows = count ?? saldosProprios.length
      }
    } else if (skuId) {
      const { data, count, error } = await supabase
        .from('est_saldos_poder_terceiros')
        .select(
          `
          quantidade,
          cad_skus (id, codigo, nome, unidade_estoque),
          crm_leads (id, nome, documento)
        `,
          { count: 'exact' },
        )
        .eq('empresa_id', empresaId)
        .eq('sku_id', skuId)
        .gt('quantidade', 0)
        .order('quantidade', { ascending: false })
        .range(from, to)
      if (error) consultaErro = error.message
      else {
        saldosTerceiros = (data as unknown as typeof saldosTerceiros) || []
        totalRows = count ?? saldosTerceiros.length
      }
    }
  }

  const qsBase = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams()
    Object.entries(extra).forEach(([k, v]) => {
      if (v) p.set(k, v)
    })
    return p.toString()
  }

  const skuParams = {
    ...(skuResolvido ? { sku_id: skuResolvido.id } : {}),
    ...(consultarSaldo ? { consultar: '1' } : {}),
  }
  const filtrosAtivos = Boolean(skuResolvido || skuBusca || local_id)

  const pagerQuery = qsBase({
    aba,
    visao,
    ...skuParams,
    ...(aba === 'proprio' && visao === 'por_local' ? { local_id } : {}),
  })

  // Agrupa posição por depósito (só totalizadores por local + linhas SKU limpas)
  const gruposLocal =
    aba === 'proprio' && visao === 'por_local'
      ? (() => {
          const map = new Map<
            string,
            {
              localId: string
              label: string
              temporario: boolean
              rows: SaldoProprioRow[]
            }
          >()
          for (const s of saldosProprios) {
            const key = s.local_id || 'x'
            const loc = s.cad_locais_estoque
            const label = loc ? `${loc.codigo} — ${loc.nome}` : 'Local não definido'
            const g = map.get(key)
            if (g) {
              g.rows.push(s)
            } else {
              map.set(key, {
                localId: s.local_id,
                label,
                temporario: loc?.temporario === true,
                rows: [s],
              })
            }
          }
          return [...map.values()]
        })()
      : []

  return (
    <div className="space-y-6 pb-20 font-sans">
      <EstoqueAreaNav />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            <Boxes className="h-5 w-5 text-emerald-400" />
            Posição de Saldos
          </h1>
        </div>

        <Link
          href="/cockpit/estoque/cardex"
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-300 bg-[#ffffff05] hover:bg-[#ffffff10] border border-[#ffffff15] rounded-xl transition-all"
        >
          <BookOpen className="h-3.5 w-3.5 text-amber-400" />
          Ver histórico no Cardex
        </Link>
      </div>

      <div className="bg-[#121820] border border-[#ffffff0a] rounded-2xl p-3 sm:p-4 space-y-3 shadow-xl">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
          <div
            className="flex min-w-0 flex-1 flex-wrap gap-1 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-1"
            role="group"
            aria-label="Posse do estoque"
          >
            <Link
              href={`/cockpit/estoque/saldos?${qsBase({
                aba: 'proprio',
                visao,
                ...skuParams,
                ...(visao === 'por_local' ? { local_id } : {}),
              })}`}
              aria-current={aba === 'proprio' ? 'true' : undefined}
              className={`inline-flex min-h-10 min-w-[9.5rem] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                aba === 'proprio'
                  ? 'border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                  : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
              }`}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              Estoque próprio
            </Link>
            <Link
              href={`/cockpit/estoque/saldos?${qsBase({
                aba: 'terceiros',
                visao,
                ...skuParams,
              })}`}
              aria-current={aba === 'terceiros' ? 'true' : undefined}
              className={`inline-flex min-h-10 min-w-[9.5rem] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                aba === 'terceiros'
                  ? 'border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                  : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
              }`}
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              Em poder de terceiros
            </Link>
          </div>

          <div
            className="flex min-w-0 flex-1 flex-wrap gap-1 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-1"
            role="group"
            aria-label="Visualização do saldo"
          >
            <Link
              href={`/cockpit/estoque/saldos?${qsBase({
                aba,
                visao: 'por_local',
                ...skuParams,
                ...(aba === 'proprio' ? { local_id } : {}),
              })}`}
              aria-current={visao === 'por_local' ? 'true' : undefined}
              className={`inline-flex min-h-10 min-w-[9.5rem] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                visao === 'por_local'
                  ? 'border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                  : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
              }`}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              Saldo por local
            </Link>
            <Link
              href={`/cockpit/estoque/saldos?${qsBase({
                aba,
                visao: 'total',
                ...skuParams,
              })}`}
              aria-current={visao === 'total' ? 'true' : undefined}
              className={`inline-flex min-h-10 min-w-[9.5rem] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                visao === 'total'
                  ? 'border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                  : 'border border-transparent text-gray-400 hover:bg-[#ffffff08] hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5 shrink-0" />
              Saldo da empresa
            </Link>
          </div>
        </div>

        <form
          id="saldos-filtros"
          method="get"
          action="/cockpit/estoque/saldos"
          className="border-t border-[#ffffff08] pt-3 space-y-3"
        >
          <input type="hidden" name="aba" value={aba} />
          <input type="hidden" name="visao" value={visao} />
          <div
            className={`grid grid-cols-1 items-start gap-3 ${
              aba === 'proprio' && visao === 'por_local'
                ? 'xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]'
                : 'sm:grid-cols-[minmax(0,1fr)_auto]'
            }`}
          >
            <EstoqueBuscaCampo
              empresaId={empresaId}
              tipo="sku"
              rotulo="Produto"
              placeholder="Código oficial, código de barras ou descrição"
              name="sku_id"
              initialQuery={skuBusca}
              initialItem={skuResolvido}
              initialCandidatos={skuCandidatos}
              initialAviso={avisoProduto}
              erroInicial={erroProduto}
              textoAttr="data-produto-texto"
              criterio="sku"
              hiddenAttr="data-sku-hidden"
              eventoNome="produto"
            />
            {aba === 'proprio' && visao === 'por_local' && (
              <EstoqueBuscaCampo
                empresaId={empresaId}
                tipo="local"
                rotulo="Local"
                placeholder="Todos os locais — código ou nome"
                name="local_id"
                initialItem={localSelecionado}
                erroInicial={erroLocal}
                textoAttr="data-local-texto"
                criterio="local"
                eventoNome="local"
              />
            )}
            <div className="flex flex-wrap items-center gap-2 self-start pt-6">
              <button
                type="submit"
                name="consultar"
                value="1"
                data-consultar="1"
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#2BAADF]/30 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 px-4 text-sm font-semibold text-[#2BAADF] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span
                  data-spin
                  className="hidden h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
                  aria-hidden="true"
                />
                <span data-label>Consultar</span>
              </button>
              {filtrosAtivos && (
                <Link
                  href={`/cockpit/estoque/saldos?${qsBase({ aba, visao })}`}
                  className="inline-flex min-h-11 items-center rounded-xl border border-[#ffffff15] px-4 text-sm font-medium text-gray-300 hover:bg-[#ffffff08] hover:text-white"
                >
                  Limpar filtros
                </Link>
              )}
            </div>
          </div>
        </form>
        <style>{`#saldos-filtros [data-invalid="1"]{border-color:#ef4444 !important}`}</style>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var form=document.getElementById('saldos-filtros');if(!form)return;var btn=form.querySelector('[data-consultar]');function restaurar(){if(!btn)return;btn.removeAttribute('data-busy');btn.removeAttribute('aria-busy');btn.disabled=false;var spin=btn.querySelector('[data-spin]');var label=btn.querySelector('[data-label]');if(spin){spin.classList.add('hidden');spin.style.display='';}if(label)label.textContent='Consultar';}function limparLocal(){var local=form.querySelector('[data-local-texto]');var box=form.querySelector('[data-erro-for="local"]');if(local){local.removeAttribute('data-invalid');local.removeAttribute('aria-invalid');}if(box){box.textContent='';box.classList.add('hidden');}}function validar(){var aba=(form.querySelector('[name="aba"]')||{}).value||'proprio';var visao=(form.querySelector('[name="visao"]')||{}).value||'por_local';var textoEl=form.querySelector('[data-produto-texto]');var hidden=form.querySelector('input[data-sku-hidden]');var local=form.querySelector('[data-local-texto]');var localId=form.querySelector('input[name="local_id"]');var texto=textoEl&&textoEl.value.trim();var sku=hidden&&hidden.value;var locTxt=local&&local.value.trim();var loc=localId&&localId.value;if((textoEl&&textoEl.getAttribute('data-buscando')==='1')||(local&&local.getAttribute('data-buscando')==='1'))return false;limparLocal();var msgProd='';var msgLoc='';if(texto&&!sku){msgProd='Selecione um produto válido na lista de resultados.';}else if(aba==='proprio'&&visao!=='total'){if(locTxt&&!loc){msgLoc='Selecione um local válido na lista de resultados.';}else if(!sku&&!loc){msgProd='Informe um produto ou selecione um local específico.';msgLoc=msgProd;}}else if(!sku){msgProd='Informe um produto para consultar.';}form.dispatchEvent(new CustomEvent('saldos-criterio',{detail:{produto:msgProd,local:msgLoc}}));if(msgLoc&&local){local.setAttribute('data-invalid','1');local.setAttribute('aria-invalid','true');}var foco=msgProd?textoEl:(msgLoc?local:null);if(foco&&foco.focus)foco.focus();return !msgProd&&!msgLoc;}form.addEventListener('submit',function(ev){var sub=ev.submitter;if(!sub||sub.getAttribute('data-consultar')!=='1')return;if(sub.getAttribute('data-busy')==='1'){ev.preventDefault();return;}if(!validar()){ev.preventDefault();return;}ev.preventDefault();var marcar=form.querySelector('input[data-consultar-flag]');if(!marcar){marcar=document.createElement('input');marcar.type='hidden';marcar.name='consultar';marcar.setAttribute('data-consultar-flag','1');form.appendChild(marcar);}marcar.value='1';sub.setAttribute('data-busy','1');sub.setAttribute('aria-busy','true');sub.disabled=true;var spin=sub.querySelector('[data-spin]');var label=sub.querySelector('[data-label]');if(spin){spin.classList.remove('hidden');spin.style.display='inline-block';}if(label)label.textContent='Consultando saldos...';var href=location.href;var timer=setTimeout(function(){if(location.href===href)restaurar();},45000);window.addEventListener('pagehide',function(){clearTimeout(timer);},{once:true});requestAnimationFrame(function(){requestAnimationFrame(function(){setTimeout(function(){try{HTMLFormElement.prototype.submit.call(form);}catch(e){clearTimeout(timer);restaurar();}},60);});});});window.addEventListener('pageshow',restaurar);})();`,
          }}
        />

        {aba === 'proprio' ? (
          visao === 'por_local' ? (
            <div className="space-y-3">
              {consultaErro ? (
                <div className="p-8 text-center text-red-400 text-xs" role="alert">
                  Erro ao consultar saldos: {consultaErro}
                </div>
              ) : motivoBloqueio === 'local_alheio' ? (
                <div className="p-8 text-center text-amber-200 text-xs" role="status">
                  Local não pertencente à empresa.
                </div>
              ) : motivoBloqueio === 'criterio' ? (
                <div className="p-8 text-center text-amber-200 text-xs" role="status">
                  Critério inválido. Informe um produto ou selecione um local específico.
                </div>
              ) : !consultarSaldo ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  {skuCandidatos.length > 0
                    ? 'Escolha o produto. O saldo só é consultado depois do SKU selecionado.'
                    : skuResolvido
                      ? 'SKU selecionado. Clique em Consultar para ver o saldo.'
                      : localDaEmpresa
                        ? 'Local selecionado. Clique em Consultar para ver o saldo.'
                        : 'Informe um produto ou selecione um local.'}
                </div>
              ) : gruposLocal.length === 0 ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  Nenhum saldo encontrado.
                </div>
              ) : (
                gruposLocal.map((g) => (
                  <div
                    key={g.localId || g.label}
                    className="rounded-xl border border-[#ffffff0a] overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-[#0e1319] border-b border-[#ffffff08]">
                      <MapPin className="h-4 w-4 text-emerald-400 shrink-0" />
                      <span className="text-base font-semibold text-white break-words">
                        {g.label}
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
                          g.temporario
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                            : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {g.temporario ? 'Temporário' : 'Definitivo'}
                      </span>
                      <span className="text-xs text-gray-500 font-mono">
                        {g.rows.length} produto(s)
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                    <table className="w-full min-w-[40rem] text-left text-sm text-gray-300">
                      <thead className="text-gray-500 uppercase tracking-wider text-[10px] border-b border-[#ffffff05]">
                        <tr>
                          <th className="py-2 px-4 font-medium">Produto</th>
                          <th className="py-2 px-4 font-medium">Lote</th>
                          <th className="py-2 px-4 font-medium">Validade</th>
                          <th className="py-2 px-4 text-right font-medium">Saldo</th>
                          <th className="py-2 px-4 text-right font-medium w-28">Cardex</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ffffff05]">
                        {g.rows.map((s) => {
                          const skuId = s.cad_skus?.id
                          const lote = unwrapLote(s.est_lotes_produto)
                          const valIso = lote?.data_validade ?? null
                          const vencido = valIso != null && valIso < hojeIso
                          const aVencer =
                            valIso != null && valIso >= hojeIso && valIso <= em30Iso
                          const cardexHref =
                            skuId && s.local_id
                              ? `/cockpit/estoque/cardex?${new URLSearchParams({
                                  sku_id: skuId,
                                  local_id: s.local_id,
                                  ...(lote?.numero_lote ? { lote: lote.numero_lote } : {}),
                                }).toString()}`
                              : skuId
                                ? `/cockpit/estoque/cardex?sku_id=${encodeURIComponent(skuId)}`
                                : null

                          return (
                            <tr key={s.id} className="hover:bg-[#ffffff03] transition-colors">
                              <td className="py-3 px-4">
                                <p className="font-mono text-sm font-semibold text-white">
                                  {s.cad_skus?.codigo}
                                </p>
                                <p className="text-sm text-gray-200 break-words">
                                  {s.cad_skus?.nome}
                                </p>
                              </td>
                              <td className="py-2.5 px-4 font-mono text-amber-300/90">
                                {lote?.numero_lote || (
                                  <span className="text-gray-600">—</span>
                                )}
                              </td>
                              <td
                                className={`py-2.5 px-4 font-mono ${
                                  vencido
                                    ? 'text-red-400'
                                    : aVencer
                                      ? 'text-amber-300'
                                      : 'text-gray-400'
                                }`}
                              >
                                {formatValidadeBr(valIso)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-base font-bold text-white whitespace-nowrap">
                                {s.quantidade}{' '}
                                <span className="text-gray-500 font-normal">
                                  {s.cad_skus?.unidade_estoque || 'UN'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                {cardexHref ? (
                                  <Link
                                    href={cardexHref}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 hover:underline"
                                    title="Composição no Cardex (SKU + local)"
                                  >
                                    <BookOpen className="h-3 w-3" />
                                    Ver Cardex
                                  </Link>
                                ) : (
                                  <span className="text-gray-600">—</span>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>
                ))
              )}
              <EstoquePagination
                page={page}
                pageSize={pageSize}
                total={totalRows}
                baseQuery={pagerQuery}
              />
            </div>
          ) : (
            <div>
              {consultaErro ? (
                <div className="p-8 text-center text-red-400 text-xs" role="alert">
                  Erro ao consultar saldos: {consultaErro}
                </div>
              ) : motivoBloqueio === 'criterio' ? (
                <div className="p-8 text-center text-amber-200 text-xs" role="status">
                  Critério inválido. Informe um produto para consultar.
                </div>
              ) : !consultarSaldo ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  {skuResolvido
                    ? 'SKU selecionado. Clique em Consultar para ver o saldo da empresa.'
                    : 'Informe o produto pelo código oficial, código de barras ou descrição. O saldo não é carregado ao abrir a tela.'}
                </div>
              ) : saldosConsolidados.length === 0 ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  Nenhum saldo encontrado.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[#ffffff0a]">
                  <table className="w-full min-w-[36rem] text-left text-sm text-gray-300">
                    <thead className="bg-[#0e1319] text-gray-500 uppercase tracking-wider text-[10px] border-b border-[#ffffff08]">
                      <tr>
                        <th className="py-3 px-4 font-medium">Produto</th>
                        <th className="py-3 px-4 text-right font-medium">
                          Saldo total (empresa)
                        </th>
                        <th className="py-3 px-4 text-right font-medium w-28">Cardex</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ffffff05]">
                      {saldosConsolidados.map((s) => {
                        const cardexHref = `/cockpit/estoque/cardex?sku_id=${encodeURIComponent(s.sku_id)}`
                        return (
                          <tr key={s.sku_id} className="hover:bg-[#ffffff03] transition-colors">
                            <td className="py-3 px-4">
                              <p className="font-mono text-sm font-semibold text-white">
                                {s.sku_codigo}
                              </p>
                              <p className="text-sm text-gray-200 break-words">{s.sku_nome}</p>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400 text-base whitespace-nowrap">
                              {s.quantidade}{' '}
                              <span className="text-gray-500 font-normal text-xs">
                                {s.unidade_estoque || 'UN'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <Link
                                href={cardexHref}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 hover:underline"
                                title="Composição no Cardex (SKU)"
                              >
                                <BookOpen className="h-3 w-3" />
                                Ver Cardex
                              </Link>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <EstoquePagination
                page={page}
                pageSize={pageSize}
                total={totalRows}
                baseQuery={pagerQuery}
              />
            </div>
          )
        ) : (
          <div>
            {consultaErro ? (
              <div className="p-8 text-center text-red-400 text-xs" role="alert">
                Erro ao consultar saldos: {consultaErro}
              </div>
            ) : motivoBloqueio === 'criterio' ? (
              <div className="p-8 text-center text-amber-200 text-xs" role="status">
                Critério inválido. Informe um produto para consultar.
              </div>
            ) : !consultarSaldo ? (
              <div className="p-8 text-center text-gray-400 text-xs">
                {skuResolvido
                  ? 'SKU selecionado. Clique em Consultar para ver o saldo em poder de terceiros.'
                  : 'Informe o produto pelo código oficial, código de barras ou descrição. O saldo não é carregado ao abrir a tela.'}
              </div>
            ) : saldosTerceiros.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-xs">
                Nenhum saldo encontrado.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#ffffff0a]">
                <table className="w-full min-w-[36rem] text-left text-sm text-gray-300">
                  <thead className="bg-[#0e1319] text-gray-500 uppercase tracking-wider text-[10px] border-b border-[#ffffff08]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Terceiro</th>
                      <th className="py-3 px-4 font-medium">Produto</th>
                      <th className="py-3 px-4 text-right font-medium">Saldo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ffffff05]">
                    {saldosTerceiros.map((st, idx) => (
                      <tr key={idx}>
                        <td className="py-3 px-4 text-white">{st.crm_leads?.nome || '—'}</td>
                        <td className="py-3 px-4">
                          <p className="font-mono text-sm font-semibold text-white">{st.cad_skus?.codigo}</p>
                          <p className="text-sm text-gray-200 break-words">{st.cad_skus?.nome}</p>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-base font-bold text-purple-400 whitespace-nowrap">
                          {st.quantidade} {st.cad_skus?.unidade_estoque || 'UN'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <EstoquePagination
              page={page}
              pageSize={pageSize}
              total={totalRows}
              baseQuery={pagerQuery}
            />
          </div>
        )}
      </div>
    </div>
  )
}
