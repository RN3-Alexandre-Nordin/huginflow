import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buscarCadastroEstoque, ESTRATEGIA_SKU_OTIMIZADA } from './buscar-cadastro.ts'

function cliente(resolver, rpcResolver) {
  const chamadas = []
  const rpcs = []
  return {
    chamadas,
    rpcs,
    rpc(fn, args) {
      rpcs.push({ fn, args })
      return Promise.resolve(rpcResolver ? rpcResolver(fn, args) : { data: [], error: null })
    },
    from(table) {
      const estado = { table, filtros: [] }
      const q = {
        select(cols) {
          estado.cols = cols
          return q
        },
        eq(col, val) {
          estado.filtros.push(['eq', col, val])
          return q
        },
        or(filtro) {
          estado.filtros.push(['or', filtro])
          return q
        },
        ilike(col, val) {
          estado.filtros.push(['ilike', col, val])
          return q
        },
        gte(col, val) {
          estado.filtros.push(['gte', col, val])
          return q
        },
        lt(col, val) {
          estado.filtros.push(['lt', col, val])
          return q
        },
        order() {
          return q
        },
        limit() {
          chamadas.push(estado)
          return Promise.resolve(resolver(estado) ?? { data: [], error: null })
        },
      }
      return q
    },
  }
}

function tem(estado, tipo, col, val) {
  return estado.filtros.some((f) => f[0] === tipo && f[1] === col && (val === undefined || f[2] === val))
}

describe('buscarCadastroEstoque', () => {
  it('acha código exato e não consulta descrição', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'eq', 'codigo', 'ATC-0418')) {
        return { data: [{ id: '1', codigo: 'ATC-0418', nome: 'exato', codigo_barras: null }], error: null }
      }
      return { data: [], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-1',
      tipo: 'sku',
      termo: 'ATC-0418',
    })
    assert.equal(r.error, null)
    assert.deepEqual(
      r.itens.map((item) => item.codigo),
      ['ATC-0418'],
    )
    assert.equal(db.chamadas.every((c) => c.filtros.some((f) => f[0] === 'eq' && f[1] === 'empresa_id' && f[2] === 'emp-1')), true)
    assert.equal(db.chamadas.some((c) => tem(c, 'ilike', 'nome')), false)
  })

  it('consulta prefixo e só depois descrição, isolando a empresa', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'ilike', 'codigo', 'CERV%')) {
        return {
          data: [
            { id: '2', codigo: 'CERV-002', nome: 'B', codigo_barras: null },
            { id: '1', codigo: 'CERV-001', nome: 'A', codigo_barras: null },
          ],
          error: null,
        }
      }
      return { data: [], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: 'CERV',
    })
    assert.deepEqual(
      r.itens.map((item) => item.codigo),
      ['CERV-001', 'CERV-002'],
    )
    assert.equal(db.chamadas.some((c) => tem(c, 'ilike', 'nome')), false)
    assert.equal(db.chamadas.every((c) => c.filtros.some((f) => f[2] === 'emp-atlas')), true)
  })

  it('consulta nome do SKU só depois do código vazio', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'ilike', 'nome')) {
        return { data: [{ id: '9', codigo: 'ZZ-1', nome: 'Camiseta', codigo_barras: null }], error: null }
      }
      return { data: [], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: 'Camiseta',
    })
    assert.equal(r.itens[0].codigo, 'ZZ-1')
    assert.equal(db.chamadas.some((c) => tem(c, 'ilike', 'nome')), true)
  })

  it('não consulta o banco quando o termo do SKU é curto', async () => {
    const db = cliente(() => ({ data: [], error: null }))
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-1',
      tipo: 'sku',
      termo: '  ',
    })
    assert.deepEqual(r.itens, [])
    assert.equal(db.chamadas.length, 0)
  })

  it('pesquisa local ativo por código e não consulta nome se houver linha', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'eq', 'codigo', 'AA1A12')) {
        return { data: [{ id: 'l1', codigo: 'AA1A12', nome: 'AA1A12' }], error: null }
      }
      return { data: [], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-1',
      tipo: 'local',
      termo: 'AA1A12',
    })
    assert.equal(r.itens[0].codigo, 'AA1A12')
    assert.equal(db.chamadas.some((c) => tem(c, 'ilike', 'nome')), false)
    assert.equal(db.chamadas[0].filtros.some((f) => f[0] === 'eq' && f[1] === 'ativo' && f[2] === true), true)
  })

  it('estratégia padrão ainda dispara prefixo mesmo com código exato', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'eq', 'codigo', 'ATC-0418')) {
        return { data: [{ id: '1', codigo: 'ATC-0418', nome: 'exato', codigo_barras: null }], error: null }
      }
      return { data: [], error: null }
    })
    await buscarCadastroEstoque(db, {
      empresaId: 'emp-1',
      tipo: 'sku',
      termo: 'ATC-0418',
    })
    assert.equal(db.chamadas.length, 4)
    assert.equal(db.chamadas.some((c) => tem(c, 'ilike', 'codigo', 'ATC-0418%')), true)
  })
})

describe('buscarCadastroEstoque sku-otimizada', () => {
  it('código exato faz uma única RPC e preserva o resultado', async () => {
    const db = cliente(undefined, (fn, args) => {
      assert.equal(fn, 'est_buscar_skus')
      assert.equal(args.p_empresa_id, 'emp-atlas')
      assert.equal(args.p_termo, 'ATC-0418')
      return { data: [{ id: '1', codigo: 'ATC-0418', nome: 'exato', codigo_barras: null }], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: 'ATC-0418',
      estrategia: ESTRATEGIA_SKU_OTIMIZADA,
    })
    assert.equal(r.error, null)
    assert.deepEqual(
      r.itens.map((item) => item.codigo),
      ['ATC-0418'],
    )
    assert.equal(db.rpcs.length, 1)
    assert.equal(db.chamadas.length, 0)
  })

  it('código de barras exato resolve numa única RPC', async () => {
    const db = cliente(undefined, () => ({
      data: [{ id: 'b1', codigo: 'SKU-BAR', nome: 'Barras', codigo_barras: '7891000100103' }],
      error: null,
    }))
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: '7891000100103',
      estrategia: ESTRATEGIA_SKU_OTIMIZADA,
    })
    assert.equal(r.itens[0].codigo, 'SKU-BAR')
    assert.equal(db.rpcs.length, 1)
    assert.equal(db.chamadas.length, 0)
  })

  it('prefixo preserva limite, ordem e isolamento da empresa', async () => {
    const db = cliente(undefined, (_fn, args) => {
      assert.equal(args.p_empresa_id, 'emp-atlas')
      assert.equal(args.p_termo, 'ATC-004')
      return {
        data: [
          { id: '2', codigo: 'ATC-0042', nome: 'B', codigo_barras: null },
          { id: '1', codigo: 'ATC-0041', nome: 'A', codigo_barras: null },
          { id: '3', codigo: 'ATC-0043', nome: 'C', codigo_barras: null },
          { id: '4', codigo: 'ATC-0044', nome: 'D', codigo_barras: null },
          { id: '5', codigo: 'ATC-0045', nome: 'E', codigo_barras: null },
          { id: '6', codigo: 'ATC-0046', nome: 'F', codigo_barras: null },
          { id: '7', codigo: 'ATC-0047', nome: 'G', codigo_barras: null },
          { id: '8', codigo: 'ATC-0048', nome: 'H', codigo_barras: null },
          { id: '9', codigo: 'ATC-0049', nome: 'I', codigo_barras: null },
        ],
        error: null,
      }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: 'ATC-004',
      estrategia: ESTRATEGIA_SKU_OTIMIZADA,
    })
    assert.deepEqual(
      r.itens.map((item) => item.codigo),
      ['ATC-0041', 'ATC-0042', 'ATC-0043', 'ATC-0044', 'ATC-0045', 'ATC-0046', 'ATC-0047', 'ATC-0048'],
    )
    assert.equal(db.rpcs.length, 1)
    assert.equal(db.chamadas.length, 0)
  })

  it('descrição também usa a mesma RPC, sem consulta direta à tabela', async () => {
    const db = cliente(undefined, (_fn, args) => {
      assert.equal(args.p_termo, 'CAMISETA MASC MANG')
      return { data: [{ id: '9', codigo: 'ATC-0418', nome: 'CAMISETA', codigo_barras: null }], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'sku',
      termo: 'CAMISETA MASC MANG',
      estrategia: ESTRATEGIA_SKU_OTIMIZADA,
    })
    assert.equal(r.itens[0].codigo, 'ATC-0418')
    assert.equal(db.rpcs.length, 1)
    assert.equal(db.chamadas.length, 0)
  })

  it('estratégia padrão não chama a RPC', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'eq', 'codigo', 'ATC-0418')) {
        return { data: [{ id: '1', codigo: 'ATC-0418', nome: 'exato', codigo_barras: null }], error: null }
      }
      return { data: [], error: null }
    })
    await buscarCadastroEstoque(db, {
      empresaId: 'emp-1',
      tipo: 'sku',
      termo: 'ATC-0418',
    })
    assert.equal(db.rpcs.length, 0)
    assert.equal(db.chamadas.length, 4)
  })

  it('não mistura empresa e ignora estratégia otimizada na busca de local', async () => {
    const db = cliente((estado) => {
      if (tem(estado, 'eq', 'codigo', 'AA1A12')) {
        return { data: [{ id: 'l1', codigo: 'AA1A12', nome: 'AA1A12' }], error: null }
      }
      return { data: [], error: null }
    })
    const r = await buscarCadastroEstoque(db, {
      empresaId: 'emp-atlas',
      tipo: 'local',
      termo: 'AA1A12',
      estrategia: ESTRATEGIA_SKU_OTIMIZADA,
    })
    assert.equal(r.itens[0].codigo, 'AA1A12')
    assert.equal(db.rpcs.length, 0)
    assert.equal(db.chamadas.every((c) => c.table === 'cad_locais_estoque'), true)
    assert.equal(db.chamadas.every((c) => c.filtros.some((f) => f[2] === 'emp-atlas')), true)
  })
})
