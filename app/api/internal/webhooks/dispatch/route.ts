import { NextRequest, NextResponse } from 'next/server'
import { runDispatch } from '@/lib/webhooks/delivery'

export const dynamic = 'force-dynamic'

// Chamado pelo pg_cron (database/migrations/schedule_webhook_dispatch.sql) a cada 10 s.
// ponytail: autentica com a service role key, que o deploy e o banco já têm; dispensa variável nova.
export async function POST(req: NextRequest) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: { code: 'unauthorized', message: 'Invalid dispatch secret' } }, { status: 401 })
  }
  return NextResponse.json(await runDispatch())
}
