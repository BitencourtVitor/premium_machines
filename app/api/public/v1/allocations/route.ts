import { publicRoute } from '@/lib/public-api/http'
import { listAllocations } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(listAllocations)
