import { authenticatePrintAgent } from './authenticate'
import { transitionJob } from './jobs'

export async function postJobAction(
  request: Request,
  id: string,
  acao: 'start' | 'sent' | 'fail' | 'indeterminate',
) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status })
  let motivo: string | undefined
  if (acao === 'fail') motivo = 'falha_comunicacao'
  const result = await transitionJob({ auth, trabalhoId: id, acao, motivo })
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json(result.body)
}
