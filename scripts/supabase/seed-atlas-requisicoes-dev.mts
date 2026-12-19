/**
 * Carga DEV das requisições Atlas pela importação canônica (adapter ATC).
 * Não baixa estoque: grava rascunho, origem planilha.
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import xlsx from 'xlsx'
import { criarRequisicao } from '../../src/lib/estoque/processar-requisicao.ts'
import {
  gruposParaCriacao,
  loadPessoasPorMatricula,
  planilhaToCanonical,
  validarEAgruparCanonical,
} from '../../src/lib/estoque/requisicao-planilha/importar.ts'
import { planilhaBufferToCsv } from '../../src/lib/estoque/requisicao-planilha/xlsx-io.ts'

const DEV_REF = 'vujqukqsfwmoezwyuoum'
const EMPRESA_ID = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
const ARQUIVO = resolve('docs/Atlas/Requisição de Material - 2026-09-14T120354.214.xlsx')

const env = parse(readFileSync(resolve('.env.local')))
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(DEV_REF)) {
  throw new Error('.env.local não aponta para o banco de DEV')
}

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function splitCodigoNome(raw: string) {
  const s = String(raw || '').trim()
  const idx = s.indexOf('::')
  if (idx < 0) return { codigo: s, nome: '' }
  return { codigo: s.slice(0, idx).trim(), nome: s.slice(idx + 2).trim() }
}

const wb = xlsx.readFile(ARQUIVO)
const bruto = xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {
  header: 1,
  defval: '',
  raw: false,
}) as string[][]
const pessoasPlanilha = new Map<string, string>()
for (const row of bruto.slice(1)) {
  const { codigo, nome } = splitCodigoNome(String(row[1] || ''))
  if (codigo && !pessoasPlanilha.has(codigo)) pessoasPlanilha.set(codigo, nome || codigo)
}

const { data: jaPessoas, error: pessoasErr } = await db
  .from('crm_leads')
  .select('codigo_externo')
  .eq('empresa_id', EMPRESA_ID)
  .in('codigo_externo', [...pessoasPlanilha.keys()])
if (pessoasErr) throw new Error(pessoasErr.message)
const existentes = new Set((jaPessoas || []).map((p) => String(p.codigo_externo)))
const novas = [...pessoasPlanilha.entries()].filter(([codigo]) => !existentes.has(codigo))
if (novas.length) {
  const { error } = await db.from('crm_leads').insert(
    novas.map(([codigo, nome]) => ({
      empresa_id: EMPRESA_ID,
      nome,
      codigo_externo: codigo,
      papeis: ['funcionario'],
      natureza: 'pf',
      ativo: true,
    }))
  )
  if (error) throw new Error(`Pessoas: ${error.message}`)
}
console.log(`Pessoas da planilha: ${pessoasPlanilha.size}. Novas: ${novas.length}.`)

const { error: addonErr } = await db
  .from('empresa_addons')
  .update({ enabled: true, commercial_status: 'active', updated_at: new Date().toISOString() })
  .eq('empresa_id', EMPRESA_ID)
  .eq('addon_codigo', 'estoque_req_adapter_atc')
if (addonErr) throw new Error(addonErr.message)

const arquivo = readFileSync(ARQUIVO)
const csv = planilhaBufferToCsv(arquivo.buffer.slice(arquivo.byteOffset, arquivo.byteOffset + arquivo.byteLength), ARQUIVO)
const pessoasPorMatricula = await loadPessoasPorMatricula(EMPRESA_ID, db)
const { rows, erros } = await planilhaToCanonical(csv, 'cliente_atc_legado', {
  empresaId: EMPRESA_ID,
  pessoasPorMatricula,
})
const { grupos, errosGlobais } = await validarEAgruparCanonical(rows, EMPRESA_ID, db)
const paraCriar = gruposParaCriacao(grupos)

const puladas: string[] = []
for (const g of grupos) {
  if (g.erro_cabecalho) puladas.push(`${g.codigo_origem}: ${g.erro_cabecalho}`)
  for (const item of g.itens) {
    if (item.erro) puladas.push(`Linha ${item.linha} ${item.sku_codigo || '(sem SKU)'}: ${item.erro}`)
  }
}

let criadas = 0
const falhas: string[] = []
for (const g of paraCriar) {
  const res = await criarRequisicao(
    {
      empresa_id: EMPRESA_ID,
      requisitante_pessoa_id: g.requisitante_pessoa_id,
      solicitante_usuario_id: null,
      observacao: g.observacao,
      origem: 'planilha',
      codigo_origem: g.codigo_origem,
      sistema_origem: g.sistema_origem,
      requisitante_nome_origem: g.requisitante_nome_origem,
      enviar_imediatamente: false,
      itens: g.itens,
    },
    db
  )
  if (!res.sucesso) {
    falhas.push(res.mensagem || g.codigo_origem || 'falha')
    continue
  }
  criadas += 1
}

console.log(`Linhas canônicas: ${rows.length}. Requisições criadas: ${criadas}.`)
console.log(`Avisos do adapter: ${erros.length}. Avisos globais: ${errosGlobais.length}.`)
console.log(`Linhas/grupos fora: ${puladas.length}`)
for (const linha of puladas.slice(0, 30)) console.log(' -', linha)
console.log(`Falhas: ${falhas.length}`)
for (const falha of falhas.slice(0, 20)) console.log(' -', falha)
if (falhas.length) process.exit(1)
console.log('Carga de requisições concluída.')
