import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as XLSX from 'xlsx'

globalThis.__perfilImportacao = {
  id: 'user-1',
  empresa_id: 'emp-1',
  role_global: 'superadmin',
  grupo_id: 'grupo-1',
}
globalThis.__espelhosImportacao = []
globalThis.__clienteImportacao = () => criarCliente()

const estado = {
  modelo: 'atlas',
  config: {
    empresa_id: 'emp-1',
    aprovacao_ativa: true,
    nivel1_grupo_id: 'grupo-1',
    nivel1_teto: -1,
    nivel2_grupo_id: 'grupo-2',
    nivel2_a_partir: -1,
  },
  recebimentoImportados: true,
  pedidos: [],
  itens: [],
  aprovacoes: [],
  rpcs: [],
  atualizacoes: [],
  caixasVistas: new Set(),
  composicoesVistas: new Set(),
  falharItens: false,
}

function sku(codigo) {
  return {
    id: `sku-${codigo}`,
    codigo,
    nome: codigo,
    unidade_estoque: 'UN',
  }
}

function executar(state) {
  if (state.op === 'update') {
    estado.atualizacoes.push({ table: state.table, payload: state.payload })
    return { data: null, error: null }
  }
  if (state.op === 'insert') {
    if (state.table === 'com_pedidos') {
      const payload = state.payload
      const existente = estado.pedidos.find((p) => p.numero === payload.numero)
      if (existente) {
        return {
          data: null,
          error: {
            code: '23505',
            message: 'duplicate key value',
            details: 'com_pedidos_empresa_numero_uq',
          },
        }
      }
      const row = {
        ...payload,
        id: `ped-${payload.numero}`,
        card_aprovacao_id: payload.card_aprovacao_id ?? null,
        card_recebimento_id: payload.card_recebimento_id ?? null,
        created_at: new Date().toISOString(),
      }
      estado.pedidos.push(row)
      return { data: { id: row.id }, error: null }
    }
    if (state.table === 'com_pedido_itens') {
      if (estado.falharItens) return { data: null, error: { message: 'falha simulada nos itens' } }
      const linhas = (Array.isArray(state.payload) ? state.payload : [state.payload]).map((item, i) => ({
        ...item,
        id: `item-${item.pedido_id}-${i}`,
      }))
      estado.itens.push(...linhas)
      return { data: linhas, error: null }
    }
    if (state.table === 'com_pedido_aprovacoes') {
      estado.aprovacoes.push(state.payload)
      return { data: state.payload, error: null }
    }
    return { data: null, error: { message: `insert inesperado em ${state.table}` } }
  }

  if (state.table === 'com_config') {
    const cols = String(state.cols || '')
    const data = {}
    if (cols.includes('planilha_pedido_modelo')) data.planilha_pedido_modelo = estado.modelo
    if (cols.includes('aprovacao_ativa')) Object.assign(data, estado.config)
    if (cols.includes('recebimento_importados')) data.recebimento_importados = estado.recebimentoImportados
    if (cols.includes('fornecedor_importacao_id')) data.fornecedor_importacao_id = 'forn-1'
    return { data, error: null }
  }
  if (state.table === 'crm_leads') {
    return { data: { id: 'forn-1', nome: 'Fornecedor Atlas', documento: '000' }, error: null }
  }
  if (state.table === 'com_pedidos') {
    const cols = String(state.cols || '')
    if (cols.includes('created_at')) {
      const numeros = state.filters.numero || []
      return {
        data: estado.pedidos.filter((p) => numeros.includes(p.numero)),
        error: null,
      }
    }
    const numeros = state.filters.numero || []
    return {
      data: estado.pedidos
        .filter((p) => !numeros.length || numeros.includes(p.numero))
        .map((p) => ({ id: p.id, numero: p.numero, fornecedor_id: p.fornecedor_id })),
      error: null,
    }
  }
  if (state.table === 'cad_skus') {
    const codigos = state.filters.codigo
    const ids = state.filters.id
    const todos = [sku('1625-0055-40'), sku('NB-01'), sku('MOU-1')]
    const rows = todos.filter((row) => {
      if (Array.isArray(codigos)) return codigos.includes(row.codigo)
      if (Array.isArray(ids)) return ids.includes(row.id)
      return true
    })
    return { data: rows, error: null }
  }
  if (state.table === 'cad_sku_depara' || state.table === 'cad_sku_unidade_conversao') {
    return { data: [], error: null }
  }
  if (state.table === 'com_pedido_itens') {
    const ids = state.filters.pedido_id
    const lista = Array.isArray(ids) ? ids : ids ? [ids] : []
    return {
      data: estado.itens.filter((item) => !lista.length || lista.includes(item.pedido_id)),
      error: null,
    }
  }
  return { data: [], error: null }
}

function criarCliente() {
  return {
    from(table) {
      const state = { table, op: 'select', cols: '', filters: {}, payload: null }
      const b = {
        select(cols) {
          state.cols = cols
          return b
        },
        eq(col, val) {
          state.filters[col] = val
          return b
        },
        in(col, val) {
          state.filters[col] = val
          return b
        },
        contains() {
          return b
        },
        ilike() {
          return b
        },
        is() {
          return b
        },
        order() {
          return b
        },
        limit() {
          const res = executar(state)
          const data = state.table === 'crm_leads' ? [res.data] : res.data
          return Promise.resolve({ data, error: res.error })
        },
        range() {
          const res = executar(state)
          return Promise.resolve({ data: Array.isArray(res.data) ? res.data : [], error: res.error })
        },
        maybeSingle() {
          const res = executar(state)
          const data = Array.isArray(res.data) ? res.data[0] || null : res.data
          return Promise.resolve({ data, error: res.error })
        },
        single() {
          const res = executar(state)
          return Promise.resolve({ data: res.error ? null : res.data, error: res.error })
        },
        insert(payload) {
          state.op = 'insert'
          state.payload = payload
          return b
        },
        update(payload) {
          state.op = 'update'
          state.payload = payload
          return b
        },
        then(resolve, reject) {
          return Promise.resolve(executar(state)).then(resolve, reject)
        },
      }
      return b
    },
    rpc(fn, args) {
      estado.rpcs.push({ fn, args })
      if (fn === 'com_registrar_caixas_fisicas') {
        return Promise.resolve({
          data: (args.p_codigos || []).map((codigo) => {
            const ja = estado.caixasVistas.has(codigo)
            estado.caixasVistas.add(codigo)
            return { codigo, resultado: ja ? 'vinculada' : 'criada', detalhe: null }
          }),
          error: null,
        })
      }
      if (fn === 'com_registrar_composicao_caixas') {
        return Promise.resolve({
          data: (args.p_itens || []).map((item) => {
            const chave = `${item.codigo}:${item.pedido_item_id}`
            const ja = estado.composicoesVistas.has(chave)
            estado.composicoesVistas.add(chave)
            return { codigo: item.codigo, resultado: ja ? 'reutilizada' : 'criada', detalhe: null }
          }),
          error: null,
        })
      }
      if (fn === 'com_espelhar_funil_pedido') {
        const pedido = estado.pedidos.find((p) => p.id === args.p_pedido_id)
        if (pedido) {
          pedido.card_aprovacao_id = `card-apr-${pedido.id}`
          pedido.card_recebimento_id = `card-rec-${pedido.id}`
        }
        return Promise.resolve({ data: null, error: null })
      }
      return Promise.resolve({ data: null, error: { message: fn } })
    },
  }
}

const { importarPedidosPlanilha } = await import('../../app/(app)/cockpit/compras/actions.ts')
const espelhos = globalThis.__espelhosImportacao

function arquivo(nome, abas) {
  const wb = XLSX.utils.book_new()
  for (const aba of abas) {
    const sheet = XLSX.utils.json_to_sheet(aba.linhas, { header: aba.header })
    XLSX.utils.book_append_sheet(wb, sheet, aba.nome)
  }
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
  return new File([buffer], nome)
}

function planilhaAtlas(numero = 'Q63413', caixa = 'UPP58-') {
  return arquivo('atlas.xlsx', [
    {
      nome: 'Export',
      linhas: [
        {
          Plant: 'BR01',
          'External Shipment ID': numero,
          Caixa: caixa,
          '0MATERIAL': '1625-0055-40',
          '0MATERIAL___T': 'Parafuso',
          DeliveryQty: '4',
          '0STRGE_BIN': 'BIN-A',
          '0STOR_LOC': 'SL1',
        },
      ],
    },
  ])
}

function planilhaPadrao(numero = 'PO-1') {
  return arquivo('pedidos.xlsx', [
    {
      nome: 'Pedidos',
      header: ['numero', 'fornecedor', 'tipo', 'item', 'quantidade', 'unidade', 'preco'],
      linhas: [
        {
          numero,
          fornecedor: 'ACME',
          tipo: 'produtivo',
          item: 'NB-01',
          quantidade: 2,
          unidade: 'UN',
          preco: 3500,
        },
      ],
    },
  ])
}

function form(file) {
  const fd = new FormData()
  fd.set('arquivo', file)
  return fd
}

describe('importarPedidosPlanilha — workflow Atlas', () => {
  it('Atlas com alçada exigente nasce aprovado, sem funil, cards ou aprovação interna', async () => {
    estado.modelo = 'atlas'
    estado.config.aprovacao_ativa = true
    estado.config.nivel1_teto = -1
    estado.config.nivel2_a_partir = -1
    estado.recebimentoImportados = true
    const res = await importarPedidosPlanilha(form(planilhaAtlas()))
    assert.equal(res.ok, true)
    assert.equal(estado.pedidos.length, 1)
    assert.equal(estado.pedidos[0].status, 'aprovado')
    assert.equal(estado.pedidos[0].criador_usuario_id, 'user-1')
    assert.equal(estado.pedidos[0].card_aprovacao_id, null)
    assert.equal(estado.pedidos[0].card_recebimento_id, null)
    assert.equal(estado.aprovacoes.length, 0)
    assert.equal(espelhos.length, 0)
    assert.equal(estado.rpcs.some((c) => c.fn === 'com_espelhar_funil_pedido'), false)
    assert.equal(estado.itens.length, 1)
    assert.equal(estado.itens[0].sku_id, 'sku-1625-0055-40')
    assert.equal(estado.itens[0].quantidade, 4)
    assert.equal(estado.rpcs.filter((c) => c.fn === 'com_registrar_caixas_fisicas').length, 1)
    assert.equal(estado.rpcs.filter((c) => c.fn === 'com_registrar_composicao_caixas').length, 1)
    assert.equal(res.caixas.criadas, 1)
    assert.equal(res.caixas.composicaoCriada, 1)
    assert.equal(res.criados, 1)
    assert.equal(res.pedidosImportados.length, 1)
    assert.equal(res.relatorio.pedidos.importados, 1)
    assert.equal(res.relatorio.pedidos.existentes, 0)
    assert.equal(res.diagnostico.etapas.planejamento_composicao.chamadas, 1)
    assert.equal(res.diagnostico.etapas.gravacao_pedidos.chamadas, 1)
    assert.equal(
      estado.atualizacoes.some((u) => u.payload?.card_aprovacao_id || u.payload?.card_recebimento_id),
      false,
    )
  })

  it('Atlas sem alçada também nasce aprovado e sem cards', async () => {
    estado.modelo = 'atlas'
    estado.config.aprovacao_ativa = false
    estado.config.nivel1_teto = null
    const antes = estado.pedidos.length
    const res = await importarPedidosPlanilha(form(planilhaAtlas('Q61937')))
    assert.equal(res.ok, true)
    const pedido = estado.pedidos.find((p) => p.numero === 'Q61937')
    assert.ok(pedido)
    assert.equal(estado.pedidos.length, antes + 1)
    assert.equal(pedido.status, 'aprovado')
    assert.equal(pedido.card_aprovacao_id, null)
    assert.equal(pedido.card_recebimento_id, null)
    assert.equal(espelhos.length, 0)
  })

  it('reimportar o mesmo embarque Atlas não duplica pedido, item, caixa nem composição', async () => {
    estado.modelo = 'atlas'
    estado.config.aprovacao_ativa = true
    const pedido = estado.pedidos.find((p) => p.numero === 'Q63413')
    pedido.created_at = '2020-01-01T00:00:00.000Z'
    const pedidos = estado.pedidos.length
    const itens = estado.itens.length
    const res = await importarPedidosPlanilha(form(planilhaAtlas('Q63413')))
    assert.equal(res.ok, true)
    assert.deepEqual(res.embarquesIgnorados, ['Q63413'])
    assert.equal(estado.pedidos.length, pedidos)
    assert.equal(estado.itens.length, itens)
    assert.equal(res.caixas.criadas, 0)
    assert.equal(res.caixas.composicaoCriada, 0)
    assert.equal(res.caixas.vinculadas, 1)
    assert.equal(res.caixas.composicaoReutilizada, 1)
    assert.equal(res.criados, 0)
    assert.equal(res.pedidosImportados.length, 0)
    assert.equal(res.relatorio.pedidos.importados, 0)
    assert.equal(res.relatorio.pedidos.existentes, 1)
    assert.equal(res.relatorio.caixas.existentes, 1)
    assert.equal(res.relatorio.composicao.existentes, 1)
    assert.equal(espelhos.length, 0)
    assert.equal(estado.rpcs.some((c) => c.fn === 'com_espelhar_funil_pedido'), false)
  })

  it('reimportar na hora, sem recuar created_at, também conta como existente', async () => {
    estado.modelo = 'atlas'
    estado.recebimentoImportados = true
    const pedido = estado.pedidos.find((p) => p.numero === 'Q61937')
    assert.ok(Date.now() - new Date(pedido.created_at).getTime() < 10 * 60 * 1000)
    const pedidos = estado.pedidos.length
    const itens = estado.itens.length
    const res = await importarPedidosPlanilha(form(planilhaAtlas('Q61937')))
    assert.equal(res.ok, true)
    assert.equal(res.criados, 0)
    assert.deepEqual(res.embarquesIgnorados, ['Q61937'])
    assert.equal(res.pedidosImportados.length, 0)
    assert.equal(estado.pedidos.length, pedidos)
    assert.equal(estado.itens.length, itens)
    assert.equal(res.relatorio.pedidos.existentes, 1)
    assert.equal(res.relatorio.pedidos.importados, 0)
  })

  it('pedido sem caixa física entra importado com aviso, sem codificar o número', async () => {
    estado.modelo = 'atlas'
    estado.recebimentoImportados = true
    const res = await importarPedidosPlanilha(form(planilhaAtlas('Q43302', '')))
    assert.equal(res.ok, true)
    assert.equal(res.criados, 1)
    assert.equal(res.pedidosImportados[0].numero, 'Q43302')
    assert.deepEqual(res.relatorio.avisos.pedidosSemCaixa, ['Q43302'])
    assert.equal(res.caixas.criadas, 0)
    assert.equal(estado.pedidos.find((p) => p.numero === 'Q43302').status, 'aprovado')
    assert.equal(estado.pedidos.find((p) => p.numero === 'Q43302').card_aprovacao_id, null)
  })

  it('falha ao gravar itens não conta o pedido como importado e informa a gravação parcial', async () => {
    estado.modelo = 'atlas'
    estado.recebimentoImportados = true
    estado.falharItens = true
    const antes = estado.pedidos.length
    const res = await importarPedidosPlanilha(form(planilhaAtlas('Q70001')))
    estado.falharItens = false
    assert.equal(res.ok, false)
    assert.equal(res.parcial, true)
    assert.equal(res.criados, 0)
    assert.equal(res.pedidosImportados.length, 0)
    assert.equal(res.relatorio.pedidos.parciais, 1)
    assert.equal(estado.pedidos.length, antes + 1)
    assert.equal(estado.itens.filter((item) => item.pedido_id === 'ped-Q70001').length, 0)
    assert.equal(res.relatorio.erros[0].etapa, 'gravacao_itens')
    assert.match(res.relatorio.erros[0].gravado, /pedido foi gravado/i)
  })

  it('importação convencional respeita a alçada e espelha o funil', async () => {
    estado.modelo = 'hugin_padrao'
    estado.recebimentoImportados = false
    estado.config.aprovacao_ativa = true
    estado.config.nivel1_teto = 0
    estado.config.nivel2_grupo_id = null
    estado.config.nivel2_a_partir = null
    const res = await importarPedidosPlanilha(form(planilhaPadrao()))
    assert.equal(res.ok, true)
    const pedido = estado.pedidos.find((p) => p.numero === 'PO-1')
    assert.equal(pedido.status, 'aguardando_aprovacao')
    assert.equal(espelhos.length, 1)
    assert.equal(espelhos[0], pedido.id)
    assert.equal(pedido.card_aprovacao_id, `card-apr-${pedido.id}`)
    assert.equal(pedido.card_recebimento_id, `card-rec-${pedido.id}`)
    assert.equal(estado.rpcs.filter((c) => c.fn === 'com_espelhar_funil_pedido').length, 1)
  })

  it('importação convencional sem alçada continua aprovada e ainda espelha o funil', async () => {
    estado.modelo = 'hugin_padrao'
    estado.recebimentoImportados = false
    estado.config.aprovacao_ativa = false
    espelhos.length = 0
    estado.rpcs = estado.rpcs.filter((c) => c.fn !== 'com_espelhar_funil_pedido')
    const res = await importarPedidosPlanilha(form(planilhaPadrao('PO-2')))
    assert.equal(res.ok, true)
    const pedido = estado.pedidos.find((p) => p.numero === 'PO-2')
    assert.equal(pedido.status, 'aprovado')
    assert.deepEqual(espelhos, [pedido.id])
    assert.equal(estado.rpcs.filter((c) => c.fn === 'com_espelhar_funil_pedido').length, 1)
    assert.equal(pedido.card_aprovacao_id, `card-apr-${pedido.id}`)
    assert.equal(pedido.card_recebimento_id, `card-rec-${pedido.id}`)
  })
})
