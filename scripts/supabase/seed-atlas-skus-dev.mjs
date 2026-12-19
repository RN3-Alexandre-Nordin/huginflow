/**
 * Carga DEV da Atlas a partir de docs/Atlas/Estoque BMX 18.09.xlsx.
 * Quantidade = coluna Disponível. Custo = coluna Valor. UM = UN.
 */
import { createClient } from '@supabase/supabase-js'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import xlsx from 'xlsx'

const DEV_REF = 'vujqukqsfwmoezwyuoum'
const EMPRESA_NOME = 'Atlas'
const ARQUIVO = resolve('docs/Atlas/Estoque BMX 18.09.xlsx')
const DOCUMENTO = 'BMX-18.09'

const env = parse(readFileSync(resolve('.env.local')))
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(DEV_REF)) {
  throw new Error('.env.local não aponta para o banco de DEV')
}

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function numero(valor) {
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor
  let texto = String(valor ?? '').replace(/R\$/gi, '').trim()
  if (!texto) return Number.NaN
  if (/^\d{1,3}(,\d{3})+,\d{2}$/.test(texto)) {
    const ultima = texto.lastIndexOf(',')
    texto = texto.slice(0, ultima).replace(/,/g, '') + '.' + texto.slice(ultima + 1)
  } else if (texto.includes(',') && texto.includes('.')) {
    texto = texto.replace(/,/g, '')
  } else if (texto.includes(',')) {
    texto = texto.replace(/\./g, '').replace(',', '.')
  }
  return Number(texto)
}

function lerPlanilha() {
  const wb = xlsx.readFile(ARQUIVO)
  const rows = xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {
    header: 1,
    defval: null,
    raw: true,
  })
  const itens = []
  for (const row of rows.slice(2)) {
    const codigo = String(row?.[0] ?? '').trim()
    const nome = String(row?.[1] ?? '').trim()
    if (!codigo && !nome) continue
    const quantidade = numero(row?.[6])
    const custo = numero(row?.[8])
    if (!codigo || !nome || !Number.isFinite(quantidade) || quantidade < 0 || !Number.isFinite(custo)) {
      throw new Error(`Linha inválida: ${codigo || '(sem código)'} / qtd=${row?.[6]} / valor=${row?.[8]}`)
    }
    itens.push({
      codigo,
      nome,
      quantidade,
      preco_custo: Math.round(custo * 10000) / 10000,
    })
  }
  const vistos = new Set()
  for (const item of itens) {
    if (vistos.has(item.codigo)) throw new Error(`Código repetido: ${item.codigo}`)
    vistos.add(item.codigo)
  }
  return itens
}

const { data: empresa, error: empresaErr } = await db
  .from('empresas')
  .select('id, nome')
  .eq('nome', EMPRESA_NOME)
  .maybeSingle()
if (empresaErr || !empresa) throw new Error(empresaErr?.message || 'Empresa Atlas não encontrada no DEV')

const { data: local, error: localErr } = await db
  .from('cad_locais_estoque')
  .select('id, codigo')
  .eq('empresa_id', empresa.id)
  .eq('codigo', 'BRANCO')
  .maybeSingle()
if (localErr || !local) throw new Error(localErr?.message || 'Local BRANCO não encontrado')

const itens = lerPlanilha()
const comSaldo = itens.filter((item) => item.quantidade > 0)
console.log(`Itens: ${itens.length}. Com saldo disponível: ${comSaldo.length}. Zerados: ${itens.length - comSaldo.length}.`)

const { count: jaExiste, error: countErr } = await db
  .from('cad_skus')
  .select('id', { count: 'exact', head: true })
  .eq('empresa_id', empresa.id)
if (countErr) throw new Error(countErr.message)
if ((jaExiste ?? 0) > 0) throw new Error(`A Atlas já tem ${jaExiste} SKUs. Carga interrompida.`)

const gravados = []
for (let i = 0; i < itens.length; i += 100) {
  const chunk = itens.slice(i, i + 100).map((item) => ({
    empresa_id: empresa.id,
    codigo: item.codigo,
    nome: item.nome,
    tipo: 'produto',
    natureza: 'fisico',
    unidade_estoque: 'UN',
    unidade_compra: 'UN',
    unidade_venda: 'UN',
    preco_custo: item.preco_custo,
    moeda: 'BRL',
    controla_estoque: true,
    ativo: true,
  }))
  const { data, error } = await db.from('cad_skus').insert(chunk).select('id, codigo')
  if (error) throw new Error(`SKU ${itemCodigo(chunk)}: ${error.message}`)
  gravados.push(...(data ?? []))
}
console.log(`SKUs gravados: ${gravados.length}`)

const porCodigo = new Map(gravados.map((row) => [row.codigo, row.id]))
const falhas = []
let movimentos = 0

async function lancar(item) {
  const skuId = porCodigo.get(item.codigo)
  if (!skuId) {
    falhas.push(`${item.codigo}: SKU não voltou do insert`)
    return
  }
  const { data, error } = await db.rpc('est_registrar_movimento_atomico', {
    p_empresa_id: empresa.id,
    p_tipo: 'entrada',
    p_sku_id: skuId,
    p_local_id: local.id,
    p_quantidade: item.quantidade,
    p_documento: DOCUMENTO,
    p_origem: 'planilha',
    p_motivo: 'Carga inicial Estoque BMX 18.09 — quantidade disponível',
    p_usuario_id: null,
    p_permitir_saldo_negativo: false,
  })
  const corpo = Array.isArray(data) ? data[0] : data
  const movimentoId = corpo && typeof corpo === 'object' ? corpo.movimento_id : null
  if (error || !movimentoId) {
    falhas.push(`${item.codigo}: ${error?.message || 'movimento sem confirmação'}`)
    return
  }
  movimentos += 1
}

function itemCodigo(chunk) {
  return chunk[0]?.codigo ?? '?'
}

const lote = 12
for (let i = 0; i < comSaldo.length; i += lote) {
  await Promise.all(comSaldo.slice(i, i + lote).map(lancar))
  if ((i + lote) % 120 === 0) console.log(`Movimentos: ${movimentos}/${comSaldo.length}`)
}

const { error: addonErr } = await db
  .from('empresa_addons')
  .update({ enabled: true, commercial_status: 'active', updated_at: new Date().toISOString() })
  .eq('empresa_id', empresa.id)
  .eq('addon_codigo', 'estoque')
if (addonErr) throw new Error(addonErr.message)

console.log(`Movimentos de entrada: ${movimentos}`)
console.log(`Falhas: ${falhas.length}`)
for (const falha of falhas.slice(0, 20)) console.log(' -', falha)
if (falhas.length) process.exit(1)
console.log('Carga concluída.')
