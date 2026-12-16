import { publicRoute } from '@/lib/public-api/http'
import { getMachine } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute<{ id: string }>((_req, { id }) => getMachine(id))
