'use server'

import { codigoErroSessao, abrirSessao, encerrarSessao, sessaoAtual, type PerfilSessao } from '../../../lib/print-agent/sessions.ts'
import { codigoErroTroca, solicitarTroca } from '../../../lib/print-agent/swaps.ts'
import {
  podeOperarImpressao,
  podeTrocarSessao,
  resultadoTrocaFalha,
  type PerfilImpressao,
} from './print-session-actions'

async function perfilAutenticado(): Promise<PerfilImpressao | null> {
  const { getMyProfile } = await import('@/lib/auth/getMyProfile')
  return getMyProfile()
}

async function client() {
  const { createAdminClient } = await import('@/utils/supabase/admin')
  return createAdminClient()
}

export async function abrirSessaoOperacional(estacaoId: string, impressoraId: string) {
  const perfil = await perfilAutenticado()
  if (!podeOperarImpressao(perfil, 'create')) return { ok: false as const, erro: 'sem_permissao' }
  try {
    const sessao = await abrirSessao(await client(), perfil as PerfilSessao, estacaoId, impressoraId)
    return { ok: true as const, sessao }
  } catch (error) {
    return { ok: false as const, erro: codigoErroSessao(error as { message?: string }) ?? 'falha' }
  }
}

export async function encerrarSessaoOperacional(sessaoId: string) {
  const perfil = await perfilAutenticado()
  if (!podeOperarImpressao(perfil, 'delete')) return { ok: false as const, erro: 'sem_permissao' }
  try {
    const sessao = await encerrarSessao(await client(), perfil as PerfilSessao, sessaoId, 'operador')
    return { ok: true as const, sessao }
  } catch (error) {
    return { ok: false as const, erro: codigoErroSessao(error as { message?: string }) ?? 'falha' }
  }
}

export async function trocarSessaoOperacional(sessaoId: string, _estacaoId: string, impressoraId: string) {
  const perfil = await perfilAutenticado()
  if (!podeTrocarSessao(perfil)) return { ok: false as const, erro: 'sem_permissao', sessaoAtiva: true, mensagem: 'Sem permissão para trocar a impressora.' }
  try {
    const db = await client()
    const troca = await solicitarTroca(db, perfil as PerfilSessao, sessaoId, impressoraId)
    const sessao = await sessaoAtual(db, perfil as PerfilSessao)
    return { ok: true as const, troca, sessao }
  } catch (error) {
    const falha = resultadoTrocaFalha()
    return {
      ok: false as const,
      erro: codigoErroTroca(error as { message?: string }) ?? codigoErroSessao(error as { message?: string }) ?? 'falha',
      mensagem: falha.ok ? '' : falha.mensagem,
      sessaoAnteriorEncerrada: false as const,
      sessaoAtiva: true as const,
    }
  }
}

/** Encerra a sessão do operador autenticado antes do sign-out. Sem permissão de encerrar, segue o logout. */
export async function encerrarSessaoNoLogout() {
  const perfil = await perfilAutenticado()
  if (!perfil || !podeOperarImpressao(perfil, 'delete')) return { encerrada: false as const }
  const db = await client()
  const sessao = await sessaoAtual(db, perfil as PerfilSessao)
  if (!sessao) return { encerrada: false as const }
  await encerrarSessao(db, perfil as PerfilSessao, sessao.id, 'operador')
  return { encerrada: true as const }
}
