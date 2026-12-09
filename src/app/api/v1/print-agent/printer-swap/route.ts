import { lerTrocaDaEstacao } from '@/lib/print-agent/swap-http'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return lerTrocaDaEstacao(request)
}
