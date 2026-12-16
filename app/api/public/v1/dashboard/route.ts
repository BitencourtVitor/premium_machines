import { publicRoute } from '@/lib/public-api/http'
import { getDashboard } from '@/lib/public-api/reports'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(() => getDashboard())
