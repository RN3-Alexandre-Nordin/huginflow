import { NextResponse } from 'next/server'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import { type PerfilSessao } from '@/lib/print-agent/sessions'
import { cancelarTrocaOperador, codigoErroTroca } from '@/lib/print-agent/swaps'
import { createAdminClient } from '@/utils/supabase/admin'
import { podeTrocarSessao, type PerfilImpressao } from '@/app/(app)/cockpit/print-session-actions'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  const perfil = (await getMyProfile()) as PerfilImpressao | null
  if (!perfil?.id) return json({ erro: 'nao_autenticado' }, 401)
  if (!podeTrocarSessao(perfil)) return json({ erro: 'sem_permissao' }, 403)
  let body: { trocaId?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ erro: 'corpo_invalido' }, 400)
  }
  if (typeof body.trocaId !== 'string' || !UUID.test(body.trocaId)) return json({ erro: 'corpo_invalido' }, 400)
  try {
    const troca = await cancelarTrocaOperador(createAdminClient(), perfil as PerfilSessao, body.trocaId)
    return json({ troca, sessaoAtiva: true })
  } catch (error) {
    const codigo = codigoErroTroca(error as { message?: string }) ?? 'falha'
    return json({ erro: codigo, sessaoAtiva: true }, codigo === 'cancelamento_inseguro' ? 409 : 409)
  }
}
