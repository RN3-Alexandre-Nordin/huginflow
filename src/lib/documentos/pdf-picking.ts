import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { formatarQuantidade, type LinhaPicking } from '../estoque/requisicao-picking'

export type PickingPdfInput = {
  empresaNome: string
  numero: string
  statusLabel: string
  avisoNaoAprovada: boolean
  requisitante: string
  dataRequisicao: string
  almoxarifado: string | null
  emitidoEm: string
  observacao: string | null
  linhas: LinhaPicking[]
  logo: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null
}

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 36
const BLACK = rgb(0.08, 0.08, 0.08)
const GRAY = rgb(0.35, 0.35, 0.35)
const LINE = rgb(0.55, 0.55, 0.55)
const HEADER_BG = rgb(0.93, 0.93, 0.93)

const COLS = [
  { key: 'item', label: 'Item', w: 28 },
  { key: 'sku', label: 'SKU', w: 68 },
  { key: 'desc', label: 'Descrição', w: 168 },
  { key: 'loc', label: 'Localização', w: 78 },
  { key: 'um', label: 'UM', w: 28 },
  { key: 'qtd', label: 'A separar', w: 52 },
  { key: 'sep', label: 'Separado', w: 58 },
  { key: 'ok', label: 'OK', w: 32 },
] as const

const TABLE_W = COLS.reduce((sum, col) => sum + col.w, 0)

function pdfSafe(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code >= 32 && code <= 255 && code !== 127 && !(code >= 128 && code <= 159)) out += ch
    else if (ch === '\n' || ch === '\t') out += ' '
  }
  return out
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = pdfSafe(text).replace(/\s+/g, ' ').trim().split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate
      continue
    }
    if (current) lines.push(current)
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word
      continue
    }
    let chunk = ''
    for (const char of word) {
      const next = chunk + char
      if (font.widthOfTextAtSize(next, size) > maxWidth && chunk) {
        lines.push(chunk)
        chunk = char
      } else {
        chunk = next
      }
    }
    current = chunk
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : ['']
}

export async function renderPickingPdf(input: PickingPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  let logo: PDFImage | null = null
  if (input.logo) {
    logo = input.logo.mime === 'image/png'
      ? await doc.embedPng(input.logo.bytes)
      : await doc.embedJpg(input.logo.bytes)
  }

  const pages: PDFPage[] = []
  const contentBottom = 52

  function addPage() {
    const page = doc.addPage([PAGE_W, PAGE_H])
    pages.push(page)
    return page
  }

  function drawIdentification(page: PDFPage, y: number) {
    page.drawText(`${input.numero}  ·  ${input.empresaNome}`, {
      x: MARGIN,
      y,
      size: 8,
      font,
      color: GRAY,
    })
    return y - 14
  }

  function drawTableHeader(page: PDFPage, y: number) {
    page.drawRectangle({ x: MARGIN, y: y - 16, width: TABLE_W, height: 18, color: HEADER_BG, borderColor: LINE, borderWidth: 0.6 })
    let x = MARGIN + 3
    for (const col of COLS) {
      page.drawText(col.label, { x, y: y - 11, size: 7.5, font: bold, color: BLACK })
      x += col.w
    }
    return y - 16
  }

  let page = addPage()
  let y = PAGE_H - MARGIN

  const titulo = 'LISTA DE SEPARAÇÃO DE MATERIAIS'
  const tituloSize = 12
  const numeroSize = 13

  if (logo) {
    const maxW = 92
    const maxH = 42
    const scale = Math.min(maxW / logo.width, maxH / logo.height)
    const w = logo.width * scale
    const h = logo.height * scale
    const textoH = tituloSize + 4 + numeroSize
    const blocoH = Math.max(h, textoH)
    page.drawImage(logo, { x: MARGIN, y: y - h - (blocoH - h) / 2, width: w, height: h })
    const textX = MARGIN + w + 10
    const textTop = y - (blocoH - textoH) / 2
    page.drawText(titulo, { x: textX, y: textTop - tituloSize, size: tituloSize, font: bold, color: BLACK })
    page.drawText(input.numero, { x: textX, y: textTop - tituloSize - 4 - numeroSize, size: numeroSize, font: bold, color: BLACK })
    y -= blocoH + 10
  } else {
    page.drawText(input.empresaNome, { x: MARGIN, y: y - 11, size: 11, font: bold, color: BLACK })
    y -= 28
    page.drawText(titulo, { x: MARGIN, y, size: tituloSize, font: bold, color: BLACK })
    y -= 16
    page.drawText(input.numero, { x: MARGIN, y, size: numeroSize, font: bold, color: BLACK })
    y -= 14
  }

  const meta: Array<[string, string]> = [
    ['Requisitante', input.requisitante],
    ['Data da requisição', input.dataRequisicao],
    ['Emissão', input.emitidoEm],
  ]
  if (input.almoxarifado) meta.splice(2, 0, ['Almoxarifado', input.almoxarifado])

  for (const [label, value] of meta) {
    page.drawText(label, { x: MARGIN, y, size: 8, font: bold, color: BLACK })
    const valueLines = wrap(value, font, 8, TABLE_W - 110)
    for (const line of valueLines) {
      page.drawText(line, { x: MARGIN + 110, y, size: 8, font, color: BLACK })
      y -= 12
    }
  }

  if (input.avisoNaoAprovada) {
    page.drawText('Requisição ainda não aprovada. A lista pode ser alterada.', {
      x: MARGIN,
      y,
      size: 8,
      font: bold,
      color: BLACK,
    })
    y -= 14
  }

  if (input.observacao?.trim()) {
    y -= 2
    page.drawText('Observação', { x: MARGIN, y, size: 8, font: bold, color: BLACK })
    y -= 12
    for (const line of wrap(input.observacao.trim(), font, 8, TABLE_W)) {
      page.drawText(line, { x: MARGIN, y, size: 8, font, color: BLACK })
      y -= 11
    }
  }

  y -= 8
  y = drawTableHeader(page, y)

  const rowPad = 6
  const lineH = 10

  for (let index = 0; index < input.linhas.length; index += 1) {
    const linha = input.linhas[index]
    const cells = [
      String(index + 1),
      linha.skuCodigo,
      linha.descricao,
      linha.localizacao ?? '',
      linha.unidade,
      formatarQuantidade(linha.quantidade),
      '',
      '',
    ]
    const wrapped = cells.map((text, col) => wrap(text || ' ', col === 5 || col === 4 ? bold : font, 8, COLS[col].w - 6))
    const linesCount = Math.max(2, ...wrapped.map((part) => part.length))
    const rowH = linesCount * lineH + rowPad

    if (y - rowH < contentBottom + 8) {
      page = addPage()
      y = PAGE_H - MARGIN
      y = drawIdentification(page, y)
      y = drawTableHeader(page, y)
    }

    page.drawRectangle({
      x: MARGIN,
      y: y - rowH,
      width: TABLE_W,
      height: rowH,
      borderColor: LINE,
      borderWidth: 0.4,
    })
    let x = MARGIN
    for (let col = 0; col < COLS.length; col += 1) {
      if (col > 0) {
        page.drawLine({
          start: { x, y },
          end: { x, y: y - rowH },
          thickness: 0.3,
          color: LINE,
        })
      }
      const parts = wrapped[col]
      let textY = y - 12
      for (const part of parts) {
        if (part.trim()) {
          page.drawText(part, {
            x: x + 3,
            y: textY,
            size: 8,
            font: col === 5 ? bold : font,
            color: BLACK,
          })
        }
        textY -= lineH
      }
      if (col === 7) {
        const box = 10
        page.drawRectangle({
          x: x + (COLS[col].w - box) / 2,
          y: y - rowH / 2 - box / 2,
          width: box,
          height: box,
          borderColor: BLACK,
          borderWidth: 0.8,
        })
      }
      x += COLS[col].w
    }
    y -= rowH
  }

  const footerBlock = 118
  if (y - footerBlock < contentBottom) {
    page = addPage()
    y = PAGE_H - MARGIN
    y = drawIdentification(page, y)
  }

  y -= 16
  page.drawText(`Total de linhas a separar: ${input.linhas.length}`, { x: MARGIN, y, size: 9, font: bold, color: BLACK })
  y -= 16
  page.drawText('Observações, faltas e divergências', { x: MARGIN, y, size: 8, font: bold, color: BLACK })
  y -= 6
  page.drawRectangle({ x: MARGIN, y: y - 48, width: TABLE_W, height: 48, borderColor: LINE, borderWidth: 0.6 })
  y -= 64

  const half = TABLE_W / 2 - 8
  page.drawText('Responsável pela separação', { x: MARGIN, y, size: 8, font, color: BLACK })
  page.drawText('Data da separação', { x: MARGIN + half + 16, y, size: 8, font, color: BLACK })
  y -= 18
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + half, y }, thickness: 0.6, color: BLACK })
  page.drawLine({ start: { x: MARGIN + half + 16, y }, end: { x: MARGIN + TABLE_W, y }, thickness: 0.6, color: BLACK })
  y -= 18
  page.drawText('Responsável pela embalagem', { x: MARGIN, y, size: 8, font, color: BLACK })
  page.drawText('Data da embalagem', { x: MARGIN + half + 16, y, size: 8, font, color: BLACK })
  y -= 18
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + half, y }, thickness: 0.6, color: BLACK })
  page.drawLine({ start: { x: MARGIN + half + 16, y }, end: { x: MARGIN + TABLE_W, y }, thickness: 0.6, color: BLACK })

  const total = pages.length
  pages.forEach((current, index) => {
    current.drawText('Gerado por HuginFlow', {
      x: MARGIN,
      y: 28,
      size: 7,
      font,
      color: GRAY,
    })
    const label = `Página ${index + 1} de ${total}`
    const width = font.widthOfTextAtSize(label, 7)
    current.drawText(label, { x: MARGIN + TABLE_W - width, y: 28, size: 7, font, color: GRAY })
  })

  return doc.save()
}
