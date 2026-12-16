import { publicRoute } from '@/lib/public-api/http'
import { listEvents } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(listEvents)
