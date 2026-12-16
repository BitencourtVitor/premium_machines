import { publicRoute } from '@/lib/public-api/http'
import { listDeletions } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(listDeletions)
