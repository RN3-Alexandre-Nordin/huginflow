'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import {
  autorizarImpressoraNaEstacao,
  consultarImpressorasDaEstacao,
  erroAutorizacao,
  revogarImpressoraNaEstacao,
  type LinhaImpressoraEstacao,
} from '@/lib/print-agent/autorizacao-estacao'
import { generateActivationCode, hashActivationCode } from '@/lib/print-agent/crypto'
import { createAdminClient } from '@/utils/supabase/admin'

const LIST_PATH = '/cockpit/configuracoes/impressao/estacoes'

function erroRpc(message: string) {
  if (message.includes('nome_obrigatorio')) return 'Informe o nome da estação.'
  if (message.includes('plataforma_invalida')) return 'Plataforma inválida.'
  if (message.includes('situacao_obrigatoria')) return 'Informe a situação cadastral.'
  if (message.includes('empresa_inativa')) return 'Empresa inativa.'
  if (message.includes('local_estoque_outra_empresa')) return 'O local de estoque não pertence a esta empresa.'
  if (message.includes('plataforma_com_credencial_ativa')) {
    return 'A plataforma não pode mudar enquanto houver credencial ativa.'
  }
  if (message.includes('estacao_inexistente')) return 'Estação não encontrada nesta empresa.'
  if (message.includes('usuario_invalido')) return 'Usuário inválido para esta empresa.'
  return 'Não foi possível gravar a estação.'
}

async function contextoAdmin() {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id || !me.id) {
    return { error: 'Sem permissão para administrar estações.' as const }
  }
  const admin = createAdminClient()
  const { data: empresa, error } = await admin
    .from('empresas')
    .select('ativo')
    .eq('id', me.empresa_id)
    .maybeSingle()
  if (error || empresa?.ativo !== true) {
    return { error: 'Empresa inativa.' as const }
  }
  return { admin, empresaId: me.empresa_id, usuarioId: me.id }
}

function lerCadastro(formData: FormData) {
  const nome = ((formData.get('nome') as string) || '').trim()
  const plataforma = (formData.get('plataforma') as string) || ''
  const local = ((formData.get('local_estoque_id') as string) || '').trim()
  const ativo = formData.get('ativo') === 'true'
  return {
    nome,
    plataforma,
    localEstoqueId: local || null,
    ativo,
  }
}

export async function createEstacao(formData: FormData) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const campos = lerCadastro(formData)
  if (!campos.nome) return { error: 'Informe o nome da estação.' }
  if (campos.plataforma !== 'windows' && campos.plataforma !== 'android') {
    return { error: 'Informe a plataforma.' }
  }

  const { error } = await ctx.admin.rpc('zpa_cadastrar_estacao', {
    p_empresa_id: ctx.empresaId,
    p_nome: campos.nome,
    p_plataforma: campos.plataforma,
    p_local_estoque_id: campos.localEstoqueId,
    p_ativo: campos.ativo,
    p_criada_por: ctx.usuarioId,
  })
  if (error) return { error: erroRpc(error.message) }

  revalidatePath(LIST_PATH)
  redirect(LIST_PATH)
}

export async function updateEstacao(id: string, formData: FormData) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const campos = lerCadastro(formData)
  if (!campos.nome) return { error: 'Informe o nome da estação.' }
  if (campos.plataforma !== 'windows' && campos.plataforma !== 'android') {
    return { error: 'Informe a plataforma.' }
  }

  const { error } = await ctx.admin.rpc('zpa_atualizar_cadastro_estacao', {
    p_empresa_id: ctx.empresaId,
    p_estacao_id: id,
    p_nome: campos.nome,
    p_plataforma: campos.plataforma,
    p_local_estoque_id: campos.localEstoqueId,
    p_ativo: campos.ativo,
  })
  if (error) return { error: erroRpc(error.message) }

  revalidatePath(LIST_PATH)
  revalidatePath(`${LIST_PATH}/${id}/editar`)
  redirect(LIST_PATH)
}

const VALIDADE_CODIGO_MS = 15 * 60 * 1000

type AdminCtx = { admin: ReturnType<typeof createAdminClient>; empresaId: string; usuarioId: string }

async function estacaoDaEmpresa(ctx: AdminCtx, estacaoId: string) {
  const { data, error } = await ctx.admin
    .from('zpa_estacoes')
    .select('id, ativo, revogada_em')
    .eq('id', estacaoId)
    .eq('empresa_id', ctx.empresaId)
    .maybeSingle()
  if (error || !data) return { error: 'Estação não encontrada nesta empresa.' as const }
  return { estacao: data }
}

async function credencialAtivaId(ctx: AdminCtx, estacaoId: string) {
  const { data, error } = await ctx.admin
    .from('zpa_credenciais')
    .select('id')
    .eq('empresa_id', ctx.empresaId)
    .eq('estacao_id', estacaoId)
    .eq('ativa', true)
    .maybeSingle()
  if (error) return { error: 'Não foi possível consultar a credencial.' as const }
  return { id: (data?.id as string | undefined) ?? null }
}

async function emitirCodigo(ctx: AdminCtx, estacaoId: string, revogarCredencial: boolean) {
  let codigo: string
  let codigoHash: string
  try {
    codigo = generateActivationCode()
    codigoHash = hashActivationCode(codigo)
  } catch {
    return { error: 'Não foi possível gerar o código de ativação.' as const }
  }
  const expiraEm = new Date(Date.now() + VALIDADE_CODIGO_MS).toISOString()
  const { data, error } = await ctx.admin.rpc('zpa_emitir_codigo_ativacao', {
    p_empresa_id: ctx.empresaId,
    p_estacao_id: estacaoId,
    p_codigo_hash: codigoHash,
    p_expira_em: expiraEm,
    p_revogar_credencial: revogarCredencial,
  })
  if (error || !data) return { error: 'Não foi possível emitir o código de ativação.' as const }

  const codigoId = data as string
  const autoria = await ctx.admin
    .from('zpa_codigos_ativacao')
    .update({ emitido_por: ctx.usuarioId })
    .eq('id', codigoId)
    .eq('empresa_id', ctx.empresaId)
    .is('usado_em', null)
  if (autoria.error) {
    await ctx.admin
      .from('zpa_codigos_ativacao')
      .update({ revogado_em: new Date().toISOString() })
      .eq('id', codigoId)
      .eq('empresa_id', ctx.empresaId)
      .is('usado_em', null)
    return { error: 'Não foi possível registrar a autoria. O código foi descartado.' as const }
  }

  revalidatePath(LIST_PATH)
  revalidatePath(`${LIST_PATH}/${estacaoId}/editar`)
  return { codigo, expiraEm }
}

export async function emitirCodigoAtivacao(estacaoId: string) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const estacao = await estacaoDaEmpresa(ctx, estacaoId)
  if ('error' in estacao) return { error: estacao.error }
  if (estacao.estacao.ativo !== true || estacao.estacao.revogada_em) {
    return { error: 'Estação inativa ou revogada não recebe código.' }
  }
  const credencial = await credencialAtivaId(ctx, estacaoId)
  if ('error' in credencial) return { error: credencial.error }
  if (credencial.id) {
    return { error: 'Há credencial ativa. A emissão comum não a revoga. Use a reativação do agente.' }
  }
  return emitirCodigo(ctx, estacaoId, false)
}

export async function revogarCredencialEstacao(estacaoId: string) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const estacao = await estacaoDaEmpresa(ctx, estacaoId)
  if ('error' in estacao) return { error: estacao.error }
  const credencial = await credencialAtivaId(ctx, estacaoId)
  if ('error' in credencial) return { error: credencial.error }
  if (!credencial.id) return { error: 'Não há credencial ativa nesta estação.' }

  const { data, error } = await ctx.admin.rpc('zpa_revogar_credencial', {
    p_empresa_id: ctx.empresaId,
    p_credencial_id: credencial.id,
  })
  if (error || data !== true) return { error: 'Não foi possível revogar a credencial.' }

  revalidatePath(LIST_PATH)
  revalidatePath(`${LIST_PATH}/${estacaoId}/editar`)
  return { ok: true as const }
}

async function comImpressoras(
  estacaoId: string,
  executar: (ctx: AdminCtx) => Promise<void>,
): Promise<{ error: string } | { impressoras: LinhaImpressoraEstacao[] }> {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error || 'Sem permissão para administrar estações.' }
  try {
    await executar(ctx)
    const impressoras = await consultarImpressorasDaEstacao(ctx.admin, ctx.empresaId, estacaoId)
    revalidatePath(`${LIST_PATH}/${estacaoId}/editar`)
    return { impressoras }
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    if (message.includes('impressora_inativa')) return { error: 'Impressora inativa não pode ser autorizada.' }
    if (message.includes('autorizacao_duplicada')) return { error: 'Esta impressora já está autorizada nesta estação.' }
    return { error: erroAutorizacao(message) }
  }
}

export async function autorizarImpressoraEstacao(estacaoId: string, impressoraId: string) {
  return comImpressoras(estacaoId, (ctx) =>
    autorizarImpressoraNaEstacao(ctx.admin, {
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      estacaoId,
      impressoraId,
    }),
  )
}

export async function revogarImpressoraEstacao(estacaoId: string, impressoraId: string) {
  return comImpressoras(estacaoId, (ctx) =>
    revogarImpressoraNaEstacao(ctx.admin, {
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      estacaoId,
      impressoraId,
    }),
  )
}

export async function reativarAgenteEstacao(estacaoId: string) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const estacao = await estacaoDaEmpresa(ctx, estacaoId)
  if ('error' in estacao) return { error: estacao.error }
  if (estacao.estacao.ativo !== true && !estacao.estacao.revogada_em) {
    return { error: 'Estação inativa no cadastro. Ative o cadastro antes de reativar o agente.' }
  }

  if (estacao.estacao.revogada_em) {
    const { data, error } = await ctx.admin.rpc('zpa_reativar_estacao', {
      p_empresa_id: ctx.empresaId,
      p_estacao_id: estacaoId,
    })
    if (error || data !== true) return { error: 'Não foi possível reativar a estação revogada.' }
  }

  return emitirCodigo(ctx, estacaoId, true)
}
