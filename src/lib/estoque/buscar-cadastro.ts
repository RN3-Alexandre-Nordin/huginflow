import {
  BUSCA_LIMITE,
  LOCAL_MIN_CHARS,
  SKU_MIN_CHARS,
  ordenarPorCodigo,
  termoLivre,
} from './busca-cadastro.mjs'

export type BuscaCadastroItem = {
  id: string
  codigo: string
  nome: string
  codigo_barras?: string | null
}

type ConsultaLista = {
  data: BuscaCadastroItem[] | null
  error: { message: string } | null
}

type FiltroLista = {
  select: (cols: string) => FiltroLista
  eq: (col: string, val: string | boolean) => FiltroLista
  or: (filtro: string) => FiltroLista
  ilike: (col: string, val: string) => FiltroLista
  gte: (col: string, val: string) => FiltroLista
  lt: (col: string, val: string) => FiltroLista
  order: (col: string) => FiltroLista
  limit: (n: number) => PromiseLike<ConsultaLista>
}

export type ClienteBusca = {
  from: (table: string) => FiltroLista
  rpc?: (
    fn: string,
    args: { p_empresa_id: string; p_termo: string },
  ) => PromiseLike<ConsultaLista>
}

/** Estratégia padrão preserva o Cardex e os demais consumidores. */
export type EstrategiaBuscaCadastro = 'padrao' | 'sku-otimizada'

export const ESTRATEGIA_SKU_OTIMIZADA: EstrategiaBuscaCadastro = 'sku-otimizada'

function curinga(term: string) {
  return term.replace(/[%_\\]/g, '\\$&')
}

function juntar(listas: BuscaCadastroItem[][], termo: string) {
  const vistos = new Map<string, BuscaCadastroItem>()
  for (const lista of listas) {
    for (const row of lista) {
      if (!vistos.has(row.id)) vistos.set(row.id, row)
    }
  }
  return ordenarPorCodigo([...vistos.values()], termo).slice(0, BUSCA_LIMITE)
}

async function consultar(query: PromiseLike<ConsultaLista>) {
  const { data, error } = await query
  if (error) return { itens: [] as BuscaCadastroItem[], error: error.message }
  return { itens: (data ?? []) as BuscaCadastroItem[], error: null }
}

async function buscarSkuPadrao(
  supabase: ClienteBusca,
  empresaId: string,
  termo: string,
): Promise<{ itens: BuscaCadastroItem[]; error: string | null }> {
  const skuCols = 'id, codigo, nome, codigo_barras'
  const prefixo = `${curinga(termo)}%`
  const [porCodigo, porBarras, prefCodigo, prefBarras] = await Promise.all([
    consultar(
      supabase.from('cad_skus').select(skuCols).eq('empresa_id', empresaId).eq('codigo', termo).limit(BUSCA_LIMITE),
    ),
    consultar(
      supabase
        .from('cad_skus')
        .select(skuCols)
        .eq('empresa_id', empresaId)
        .eq('codigo_barras', termo)
        .limit(BUSCA_LIMITE),
    ),
    consultar(
      supabase
        .from('cad_skus')
        .select(skuCols)
        .eq('empresa_id', empresaId)
        .ilike('codigo', prefixo)
        .order('codigo')
        .limit(BUSCA_LIMITE),
    ),
    consultar(
      supabase
        .from('cad_skus')
        .select(skuCols)
        .eq('empresa_id', empresaId)
        .ilike('codigo_barras', prefixo)
        .order('codigo')
        .limit(BUSCA_LIMITE),
    ),
  ])
  if (porCodigo.error) return porCodigo
  if (porBarras.error) return porBarras
  if (prefCodigo.error) return prefCodigo
  if (prefBarras.error) return prefBarras
  const exatos = juntar([porCodigo.itens, porBarras.itens], termo)
  if (exatos.length > 0) return { itens: exatos, error: null }
  const prefixos = juntar([prefCodigo.itens, prefBarras.itens], termo)
  if (prefixos.length > 0) return { itens: prefixos, error: null }

  return consultar(
    supabase
      .from('cad_skus')
      .select(skuCols)
      .eq('empresa_id', empresaId)
      .ilike('nome', `%${curinga(termo)}%`)
      .order('codigo')
      .limit(BUSCA_LIMITE),
  )
}

/**
 * Pesquisa opt-in: uma RPC consolida igualdade, prefixo e descrição.
 * A função no Postgres preserva o curto-circuito da busca exata, a faixa
 * leakproof do prefixo e o limite de 8 registros.
 */
async function buscarSkuOtimizado(
  supabase: ClienteBusca,
  empresaId: string,
  termo: string,
): Promise<{ itens: BuscaCadastroItem[]; error: string | null }> {
  if (typeof supabase.rpc !== 'function') {
    return { itens: [], error: 'Pesquisa de SKU indisponível.' }
  }
  const { data, error } = await supabase.rpc('est_buscar_skus', {
    p_empresa_id: empresaId,
    p_termo: termo,
  })
  if (error) return { itens: [], error: error.message }
  return { itens: ordenarPorCodigo((data ?? []) as BuscaCadastroItem[], termo).slice(0, BUSCA_LIMITE), error: null }
}

export async function buscarCadastroEstoque(
  supabase: ClienteBusca,
  input: {
    empresaId: string
    tipo: 'sku' | 'local'
    termo: string
    estrategia?: EstrategiaBuscaCadastro
  },
): Promise<{ itens: BuscaCadastroItem[]; error: string | null }> {
  const empresaId = input.empresaId.trim()
  const termo = termoLivre(input.termo)
  if (!empresaId) return { itens: [], error: 'Empresa da sessão não identificada.' }

  if (input.tipo === 'sku') {
    if (termo.length < SKU_MIN_CHARS) return { itens: [], error: null }
    if (input.estrategia === ESTRATEGIA_SKU_OTIMIZADA) {
      return buscarSkuOtimizado(supabase, empresaId, termo)
    }
    return buscarSkuPadrao(supabase, empresaId, termo)
  }

  if (termo.length < LOCAL_MIN_CHARS) return { itens: [], error: null }
  const localCols = 'id, codigo, nome'
  const [porCodigo, prefixo] = await Promise.all([
    consultar(
      supabase
        .from('cad_locais_estoque')
        .select(localCols)
        .eq('empresa_id', empresaId)
        .eq('ativo', true)
        .eq('codigo', termo)
        .limit(BUSCA_LIMITE),
    ),
    consultar(
      supabase
        .from('cad_locais_estoque')
        .select(localCols)
        .eq('empresa_id', empresaId)
        .eq('ativo', true)
        .ilike('codigo', `${curinga(termo)}%`)
        .order('codigo')
        .limit(BUSCA_LIMITE),
    ),
  ])
  if (porCodigo.error) return porCodigo
  if (prefixo.error) return prefixo
  if (porCodigo.itens.length > 0) return { itens: juntar([porCodigo.itens], termo), error: null }
  if (prefixo.itens.length > 0) return { itens: juntar([prefixo.itens], termo), error: null }

  return consultar(
    supabase
      .from('cad_locais_estoque')
      .select(localCols)
      .eq('empresa_id', empresaId)
      .eq('ativo', true)
      .ilike('nome', `%${curinga(termo)}%`)
      .order('codigo')
      .limit(BUSCA_LIMITE),
  )
}
