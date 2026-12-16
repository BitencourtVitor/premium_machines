import { publicRoute } from '@/lib/public-api/http'
import { listSuppliers } from '@/lib/public-api/resources'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(req => listSuppliers(req, true))
