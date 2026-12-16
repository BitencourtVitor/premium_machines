import { publicRoute } from '@/lib/public-api/http'
import { listRefuelings } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(listRefuelings)
