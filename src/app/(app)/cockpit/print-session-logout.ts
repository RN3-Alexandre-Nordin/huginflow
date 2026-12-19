import { codigoErroSessao, encerrarSessao, sessaoAtual, type PerfilSessao } from '../../../lib/print-agent/sessions.ts'
import { encerramentoOperacionalIdempotente, type PerfilImpressao } from './print-session-actions'

/**
 * Mesma rotina do encerramento manual (`encerrarSessao` → `zpa_encerrar_sessao`),
 * restrita ao usuário autenticado e à empresa do perfil.
 *
 * Não é server action: o logoff precisa aguardá-la no mesmo pedido, antes do signOut.
 * Uma server action aninhada não enxerga a sessão do usuário e não pode travar o logoff.
 * Não espera o agente. O sincronismo observa o status e chama disconnectSafely().
 */
export async function encerrarSessaoNoLogout() {
  const { getMyProfile } = await import('@/lib/auth/getMyProfile')
  const perfil = (await getMyProfile()) as PerfilImpressao | null
  if (!perfil?.id || perfil.ativo === false || !perfil.empresa_id) return { encerrada: false as const }
  try {
    const { createAdminClient } = await import('@/utils/supabase/admin')
    const db = createAdminClient()
    const sessao = await sessaoAtual(db, perfil as PerfilSessao)
    if (!sessao) return { encerrada: false as const }
    await encerrarSessao(db, perfil as PerfilSessao, sessao.id, 'operador')
    return { encerrada: true as const }
  } catch (error) {
    const codigo = codigoErroSessao(error as { message?: string })
    if (encerramentoOperacionalIdempotente(codigo)) return { encerrada: false as const }
    console.error(
      '[print-session] falha ao encerrar a sessão operacional no logoff',
      codigo ?? (error instanceof Error ? error.message : 'falha'),
    )
    return { encerrada: false as const }
  }
}
