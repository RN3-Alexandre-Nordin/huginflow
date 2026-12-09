import { NextResponse } from 'next/server'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import { codigoErroSessao, sessaoAtual, type PerfilSessao } from '@/lib/print-agent/sessions'
import { codigoErroTroca, solicitarTroca } from '@/lib/print-agent/swaps'
import { createAdminClient } from '@/utils/supabase/admin'
import { podeTrocarSessao, resultadoTrocaFalha, type PerfilImpressao } from '@/app/(app)/cockpit/print-session-actions'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  const perfil = (await getMyProfile()) as PerfilImpressao | null
  if (!perfil?.id) return json({ erro: 'nao_autenticado' }, 401)
  if (!podeTrocarSessao(perfil)) return json({ erro: 'sem_permissao' }, 403)
  let body: { sessaoId?: unknown; impressoraId?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ erro: 'corpo_invalido' }, 400)
  }
  if (typeof body.sessaoId !== 'string' || !UUID.test(body.sessaoId)) return json({ erro: 'corpo_invalido' }, 400)
  if (typeof body.impressoraId !== 'string' || !UUID.test(body.impressoraId)) return json({ erro: 'corpo_invalido' }, 400)

  const db = createAdminClient()
  try {
    const troca = await solicitarTroca(db, perfil as PerfilSessao, body.sessaoId, body.impressoraId)
    const sessao = await sessaoAtual(db, perfil as PerfilSessao)
    return json({ troca, sessao, trabalhosTransferidos: false })
  } catch (error) {
    const falha = resultadoTrocaFalha()
    return json({
      erro: codigoErroTroca(error as { message?: string }) ?? codigoErroSessao(error as { message?: string }) ?? 'falha',
      mensagem: falha.ok ? '' : falha.mensagem,
      sessaoAtiva: true,
      sessaoAnteriorEncerrada: false,
    }, 409)
  }
}
