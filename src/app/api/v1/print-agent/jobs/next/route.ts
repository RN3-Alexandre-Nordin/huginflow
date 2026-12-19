import { authenticatePrintAgent } from '@/lib/print-agent/authenticate'
import { reserveNextJob } from '@/lib/print-agent/jobs'

export async function GET(request: Request) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status })
  const result = await reserveNextJob(auth)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json(result.body)
}
