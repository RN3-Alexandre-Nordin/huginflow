/** Prévia DEV. Não grava local, pedido, caixa, leitura nem saldo. */
import XLSX from 'xlsx'
import { codigoLocalInformado } from '../../src/lib/compras/local-padrao-sku.mjs'

const arquivo = process.argv[2]
if (!arquivo) {
  console.error('Informe o caminho da planilha histórica.')
  process.exit(1)
}

const livro = XLSX.readFile(arquivo, { cellDates: false })
const aba = livro.Sheets.Export || livro.Sheets[livro.SheetNames[0]]
const linhas = XLSX.utils.sheet_to_json(aba, { defval: '' })
const grupos = new Map()
for (const linha of linhas) {
  const codigo = String(linha['0MATERIAL'] ?? '').trim()
  if (!codigo) continue
  const local = codigoLocalInformado(linha['0STRGE_BIN'])
  const atual = grupos.get(codigo) || new Set()
  atual.add(local)
  grupos.set(codigo, atual)
}

const resumo = [...grupos.entries()].map(([codigo, locais]) => ({
  codigo,
  locais: [...locais],
  ambiguo: locais.size > 1,
}))
const ambiguos = resumo.filter((item) => item.ambiguo).map((item) => ({ codigo: item.codigo, locais: item.locais }))
console.log(JSON.stringify({
  arquivo,
  skusNaPlanilha: resumo.length,
  ambiguos,
  unicos: resumo.length - ambiguos.length,
}))
