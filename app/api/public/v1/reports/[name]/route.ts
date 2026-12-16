import { publicRoute } from '@/lib/public-api/http'
import { getReport } from '@/lib/public-api/reports'

export const dynamic = 'force-dynamic'
export const GET = publicRoute<{ name: string }>((req, { name }) => getReport(req, name))
