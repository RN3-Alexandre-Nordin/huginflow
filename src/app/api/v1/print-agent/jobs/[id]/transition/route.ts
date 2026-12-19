import { authenticatePrintAgent } from '@/lib/print-agent/authenticate'
import { transitionJob } from '@/lib/print-agent/jobs'

const ACOES = {
  start: 'start',
  sent: 'sent',
  fail: 'fail',
  indeterminate: 'indeterminate',
} as const

export async function postJobAction(request: Request, id: string, acao: keyof typeof ACOES) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status })
  let motivo: string | undefined
  if (acao === 'fail') {
    const raw = await request.json().catch(() => null)
    motivo = raw && typeof raw === 'object' && typeof (raw as { reason?: unknown }).reason === 'string'
      ? (raw as { reason: string }).reason
      : 'falha_comunicacao'
  }
  const result = await transitionJob({ auth, trabalhoId: id, acao: ACOES[acao], motivo })
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json(result.body)
}
