import { NextResponse } from 'next/server'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import { loadEmpresaLogoBytes } from '@/lib/empresas/logo'
import {
  almoxarifadoDaLista,
  avaliarImpressaoRequisicao,
  montarLinhasPicking,
  nomeArquivoPicking,
  rotuloStatusRequisicao,
  type ItemPickingEntrada,
} from '@/lib/estoque/requisicao-picking'
import { renderPickingPdf } from '@/lib/documentos/pdf-picking'
import { hasPermission } from '@/utils/permissions'
import { createAdminClient } from '@/utils/supabase/admin'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function erro(mensagem: string, status: number) {
  return NextResponse.json({ error: mensagem }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function logFalha(etapa: string, requisicaoId: string, error: { code?: string; message?: string } | null) {
  console.error('[picking-list] falha', {
    etapa,
    requisicaoId,
    code: error?.code ?? null,
    message: error?.message ?? null,
  })
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID.test(id)) return erro('Requisição não encontrada.', 404)

  const me = await getMyProfile()
  if (!me) return erro('É necessário estar autenticado.', 401)

  const isSuperAdmin = me.role_global === 'superadmin'
  const canView =
    isSuperAdmin ||
    hasPermission(me, 'estoque_requisicoes', 'view') ||
    hasPermission(me, 'estoque', 'view')
  if (!canView) return erro('Sem permissão para consultar esta requisição.', 403)
  if (!isSuperAdmin && !me.empresa_id) return erro('Sessão sem empresa.', 403)

  const supabase = await createClient()
  let query = supabase
    .from('est_requisicoes')
    .select(
      `
      id, empresa_id, numero, status, observacao, created_at,
      crm_leads!est_requisicoes_requisitante_pessoa_id_fkey (nome)
    `,
    )
    .eq('id', id)
  if (!isSuperAdmin) query = query.eq('empresa_id', me.empresa_id)

  const { data: requisicao, error } = await query.maybeSingle()
  if (error) {
    logFalha('cabecalho', id, error)
    return erro('Não foi possível recuperar a requisição.', 500)
  }
  if (!requisicao) return erro('Requisição não encontrada.', 404)

  const decisao = avaliarImpressaoRequisicao(String(requisicao.status))
  if (!decisao.ok) return erro(decisao.mensagem, 409)

  const { data: itens, error: itensError } = await supabase
    .from('est_requisicao_itens')
    .select(
      `
      id, empresa_id, sku_id, quantidade_pendente, status_item, created_at,
      cad_skus (codigo, nome, unidade_estoque),
      cad_locais_estoque (codigo, nome, temporario)
    `,
    )
    .eq('requisicao_id', id)
    .eq('empresa_id', requisicao.empresa_id)
    .order('created_at', { ascending: true })

  if (itensError) {
    logFalha('itens', id, itensError)
    return erro('Não foi possível recuperar os itens da requisição.', 500)
  }

  const entradas: ItemPickingEntrada[] = (itens ?? []).map((item, index) => {
    const sku = item.cad_skus as { codigo?: string; nome?: string; unidade_estoque?: string } | null
    const local = item.cad_locais_estoque as { codigo?: string; nome?: string; temporario?: boolean } | null
    return {
      ordem: index,
      skuCodigo: sku?.codigo || '—',
      descricao: sku?.nome || (item.sku_id ? '' : 'SKU não cadastrado'),
      unidade: sku?.unidade_estoque || 'UN',
      quantidadePendente: Number(item.quantidade_pendente),
      statusItem: String(item.status_item || ''),
      localCodigo: local?.codigo ?? null,
      localNome: local?.nome ?? null,
      localTemporario: local?.temporario === true,
    }
  })

  const linhas = montarLinhasPicking(entradas)
  if (linhas.length === 0) {
    return erro('Não existem materiais pendentes para separação.', 409)
  }

  const admin = createAdminClient()
  const { data: empresaRow, error: empresaError } = await admin
    .from('empresas')
    .select('nome, logo_path')
    .eq('id', requisicao.empresa_id)
    .maybeSingle()
  if (empresaError || !empresaRow) {
    logFalha('empresa', id, empresaError)
    return erro('Não foi possível recuperar os dados da empresa.', 500)
  }

  let logo: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null = null
  if (empresaRow.logo_path) {
    try {
      const loaded = await loadEmpresaLogoBytes({
        empresaId: requisicao.empresa_id,
        logoPath: empresaRow.logo_path,
        download: async (path) => {
          const { data, error: downloadError } = await admin.storage.from('empresa-assets').download(path)
          if (downloadError || !data) return { error: downloadError?.message ?? 'Falha ao baixar o logotipo.' }
          return { bytes: new Uint8Array(await data.arrayBuffer()) }
        },
      })
      if (!loaded.ok) {
        console.error('[picking-list] logotipo indisponível', { empresaId: requisicao.empresa_id, motivo: loaded.error })
      } else if (loaded.logo) {
        logo = { bytes: loaded.logo.bytes, mime: loaded.logo.mime }
      }
    } catch (err) {
      console.error('[picking-list] falha ao recuperar logotipo', { empresaId: requisicao.empresa_id, err })
    }
  }

  const pessoa = requisicao.crm_leads as { nome?: string } | null
  const emitido = new Date()

  let pdf: Uint8Array
  try {
    pdf = await renderPickingPdf({
      empresaNome: empresaRow.nome || 'Empresa',
      numero: String(requisicao.numero),
      statusLabel: rotuloStatusRequisicao(String(requisicao.status)),
      avisoNaoAprovada: decisao.avisoNaoAprovada,
      requisitante: pessoa?.nome || '—',
      dataRequisicao: new Date(requisicao.created_at).toLocaleString('pt-BR'),
      almoxarifado: almoxarifadoDaLista(linhas),
      emitidoEm: emitido.toLocaleString('pt-BR'),
      observacao: (requisicao.observacao as string | null) ?? null,
      linhas,
      logo,
    })
  } catch (err) {
    console.error('[picking-list] falha ao gerar PDF', err)
    return erro('Não foi possível gerar o PDF da requisição.', 500)
  }

  const filename = nomeArquivoPicking(String(requisicao.numero))
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
