import { notFound, publicRoute } from '@/lib/public-api/http'

export const dynamic = 'force-dynamic'
export const GET = publicRoute(async () => { throw notFound('Endpoint') })
