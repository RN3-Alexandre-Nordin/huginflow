import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { describe, it } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import pdfParse from 'pdf-parse/lib/pdf-parse.js'
import { renderPickingPdf } from '../documentos/pdf-picking.ts'
import {
  almoxarifadoDaLista,
  avaliarImpressaoRequisicao,
  fitBox,
  formatarQuantidade,
  montarLinhasPicking,
  nomeArquivoPicking,
} from './requisicao-picking.ts'

const base = (over = {}) => ({
  ordem: 0,
  skuCodigo: 'SKU-1',
  descricao: 'Parafuso',
  unidade: 'UN',
  quantidadePendente: 2,
  statusItem: 'pendente',
  localCodigo: null,
  localNome: null,
  localTemporario: false,
  ...over,
})

describe('regras da lista de separação', () => {
  it('permite rascunho e pendente com aviso', () => {
    const rascunho = avaliarImpressaoRequisicao('rascunho')
    const pendente = avaliarImpressaoRequisicao('pendente_aprovacao')
    assert.equal(rascunho.ok && rascunho.avisoNaoAprovada, true)
    assert.equal(pendente.ok && pendente.avisoNaoAprovada, true)
    assert.equal(avaliarImpressaoRequisicao('aprovada').ok, true)
    assert.equal(avaliarImpressaoRequisicao('atendida_parcial').ok, true)
  })

  it('bloqueia cancelada, rejeitada e integralmente atendida', () => {
    assert.equal(avaliarImpressaoRequisicao('cancelada').ok, false)
    assert.equal(avaliarImpressaoRequisicao('rejeitada').ok, false)
    assert.equal(avaliarImpressaoRequisicao('atendida_total').ok, false)
  })

  it('imprime só o saldo pendente e omite item integral', () => {
    const linhas = montarLinhasPicking([
      base({ ordem: 0, quantidadePendente: 2 }),
      base({ ordem: 1, skuCodigo: 'SKU-2', quantidadePendente: 6, descricao: 'Arruela' }),
      base({ ordem: 2, skuCodigo: 'SKU-3', quantidadePendente: 0, statusItem: 'atendido' }),
    ])
    assert.deepEqual(linhas.map((l) => l.quantidade), [2, 6])
    assert.equal(formatarQuantidade(1.5), '1,5')
  })

  it('não escolhe localização quando há ambiguidade e ordena quando todas são inequívocas', () => {
    const semLocal = montarLinhasPicking([
      base({ ordem: 0, skuCodigo: 'B', descricao: 'B' }),
      base({ ordem: 1, skuCodigo: 'A', localCodigo: 'A1', localNome: 'Rua A', descricao: 'A' }),
    ])
    assert.equal(semLocal[0].skuCodigo, 'B')
    assert.equal(semLocal[0].localizacao, null)
    assert.equal(almoxarifadoDaLista(semLocal), null)

    const comLocal = montarLinhasPicking([
      base({ ordem: 0, skuCodigo: 'B', localCodigo: 'B2', localNome: 'Rua B' }),
      base({ ordem: 1, skuCodigo: 'A', localCodigo: 'A1', localNome: 'Rua A' }),
    ])
    assert.deepEqual(comLocal.map((l) => l.skuCodigo), ['A', 'B'])
    assert.equal(almoxarifadoDaLista(comLocal), null)
  })

  it('ignora local temporário e sanitiza o nome do arquivo', () => {
    const linhas = montarLinhasPicking([
      base({ localCodigo: 'TMP', localNome: 'Temp', localTemporario: true }),
    ])
    assert.equal(linhas[0].localizacao, null)
    assert.equal(nomeArquivoPicking('REQ/2026 0001'), 'requisicao-REQ-2026-0001.pdf')
  })

  it('preserva proporção do logotipo', () => {
    const wide = fitBox(200, 50, 92, 42)
    assert.ok(Math.abs(wide.width / wide.height - 4) < 0.01)
    assert.ok(wide.width <= 92 && wide.height <= 42)
  })
})

function png1x2() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAAEklEQVR4nGP8z8Dwn4EIwDiqAADkYATvJ3vNkgAAAABJRU5ErkJggg==',
    'base64',
  )
}

describe('renderização do PDF', () => {
  it('gera várias páginas, acentos e cabeçalho repetido, sem aviso de aprovação', async () => {
    const linhas = Array.from({ length: 48 }, (_, i) => ({
      ordem: i,
      skuCodigo: `SKU-${String(i + 1).padStart(3, '0')}`,
      descricao: i === 3
        ? 'Parafuso sextavado de aço zincado com descrição muito longa para forçar quebra de linha e acentuação: não, ação, çedilha.'
        : `Peça ${i + 1} — manutenção`,
      unidade: i % 2 === 0 ? 'UN' : 'KG',
      quantidade: i === 5 ? 1.25 : i + 1,
      localizacao: `A-${String(i).padStart(2, '0')}`,
    }))
    const bytes = await renderPickingPdf({
      empresaNome: 'Oficina São José',
      numero: 'REQ-0007',
      statusLabel: 'Rascunho',
      avisoNaoAprovada: true,
      requisitante: 'João Conceição',
      dataRequisicao: '04/12/2026',
      almoxarifado: null,
      emitidoEm: '04/12/2026 12:00',
      observacao: 'Entregar no turno da manhã.',
      linhas,
      logo: { bytes: png1x2(), mime: 'image/png' },
    })
    const doc = await PDFDocument.load(bytes)
    assert.ok(doc.getPageCount() >= 2)
    const parsed = await pdfParse(Buffer.from(bytes))
    assert.match(parsed.text, /LISTA DE SEPARA/)
    assert.match(parsed.text, /REQ-0007/)
    assert.doesNotMatch(parsed.text, /não aprovada|pode ser alterada/)
    assert.match(parsed.text, /çedilha/)
    assert.match(parsed.text, /Gerado por HuginFlow/)
    assert.match(parsed.text, /Página 1 de/)
    assert.match(parsed.text, /Página 2 de/)
    assert.doesNotMatch(parsed.text, /R\$|preço|custo/i)
    await mkdir('docs/testes', { recursive: true })
    await writeFile('docs/testes/requisicao-REQ-0007-separacao.pdf', bytes)
  })

  it('segue sem logotipo quando a imagem não é incorporada pelo chamador', async () => {
    const bytes = await renderPickingPdf({
      empresaNome: 'Sem Logo Ltda',
      numero: 'REQ-1',
      statusLabel: 'Aprovada para atendimento',
      avisoNaoAprovada: false,
      requisitante: 'Maria',
      dataRequisicao: '04/12/2026',
      almoxarifado: 'ALM — Almoxarifado',
      emitidoEm: '04/12/2026 12:00',
      observacao: null,
      linhas: [{ ordem: 0, skuCodigo: 'ABC', descricao: 'Unico item', unidade: 'UN', quantidade: 2, localizacao: 'ALM — Almoxarifado' }],
      logo: null,
    })
    const doc = await PDFDocument.load(bytes)
    assert.equal(doc.getPageCount(), 1)
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-')
  })
})
