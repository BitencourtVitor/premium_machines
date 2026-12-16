import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { verifyPin } from '@/lib/auth'
import { sha256 } from '@/lib/public-api/http'
import { issueTicket, readTicket } from '@/lib/public-api/adminTicket'
import { resendDelivery, sendPing, WEBHOOK_EVENTS } from '@/lib/webhooks/delivery'

export const dynamic = 'force-dynamic'

// Tela Configurações > Acesso à API (só admin/dev). GET devolve tudo o que a tela mostra;
// POST recebe { action, ... }. Toda chamada exige o ticket de /unlock (PIN do admin).

const fail = (status: number, message: string) => NextResponse.json({ success: false, message }, { status })
const isAdmin = (role: string) => role === 'admin' || role === 'dev'

export async function GET(req: NextRequest) {
  if (!readTicket(req.headers.get('x-admin-ticket'))) return fail(401, 'Sessão de acesso à API expirada')
  const tokenId = req.nextUrl.searchParams.get('tokenId')

  let logs = supabaseServer.from('api_request_log')
    .select('id, token_id, method, path, query, status, duration_ms, created_at')
    .order('created_at', { ascending: false }).limit(200)
  if (tokenId) logs = logs.eq('token_id', tokenId)

  const [tokens, logRows, endpoints, deliveries] = await Promise.all([
    supabaseServer.from('api_tokens').select('id, name, token_prefix, created_at, revoked_at, last_used_at').order('created_at', { ascending: false }),
    logs,
    supabaseServer.from('webhook_endpoints').select('id, url, enabled, events, created_at, updated_at').order('created_at'),
    supabaseServer.from('webhook_deliveries')
      .select('id, endpoint_id, event, status, attempts, last_status_code, next_attempt_at, created_at, delivered_at, webhook_attempts(attempt, status_code, duration_ms, error, created_at)')
      .order('created_at', { ascending: false }).limit(100),
  ])
  return NextResponse.json({
    success: true,
    events: WEBHOOK_EVENTS,
    tokens: tokens.data || [],
    logs: logRows.data || [],
    endpoints: endpoints.data || [],
    deliveries: deliveries.data || [],
  })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))

  if (body.action === 'unlock') {
    const { data: user } = await supabaseServer.from('users').select('id, nome, role, pin_hash, validado').eq('id', body.userId).maybeSingle()
    if (!user || !user.validado || !isAdmin(user.role) || !body.pin || !(await verifyPin(String(body.pin), user.pin_hash))) {
      return fail(401, 'PIN incorreto ou usuário sem permissão')
    }
    return NextResponse.json({ success: true, ticket: issueTicket(user) })
  }

  const admin = readTicket(req.headers.get('x-admin-ticket'))
  if (!admin) return fail(401, 'Sessão de acesso à API expirada')

  switch (body.action) {
    case 'createToken': {
      const name = String(body.name || '').trim()
      if (!name) return fail(400, 'Informe um nome para o token')
      const token = `pm_${randomBytes(24).toString('base64url')}`
      const { error } = await supabaseServer.from('api_tokens').insert({
        name, token_hash: sha256(token), token_prefix: token.slice(0, 10), created_by: admin.id,
      })
      if (error) return fail(500, error.message)
      return NextResponse.json({ success: true, token })
    }
    case 'revokeToken':
      await supabaseServer.from('api_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', body.id).is('revoked_at', null)
      return NextResponse.json({ success: true })

    case 'createEndpoint': {
      const url = String(body.url || '').trim()
      if (!/^https:\/\/[^\s]+$/i.test(url)) return fail(400, 'A URL precisa começar com https://')
      const secret = `whsec_${randomBytes(24).toString('base64url')}`
      const events = Array.isArray(body.events) && body.events.length ? body.events : null
      const { error } = await supabaseServer.from('webhook_endpoints').insert({ url, secret, events, created_by: admin.id })
      if (error) return fail(500, error.message)
      return NextResponse.json({ success: true, secret })
    }
    case 'updateEndpoint': {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled
      if (Array.isArray(body.events)) patch.events = body.events.length ? body.events : null
      await supabaseServer.from('webhook_endpoints').update(patch).eq('id', body.id)
      return NextResponse.json({ success: true })
    }
    case 'deleteEndpoint':
      await supabaseServer.from('webhook_endpoints').delete().eq('id', body.id)
      return NextResponse.json({ success: true })

    case 'ping':
      return NextResponse.json({ success: true, result: await sendPing(body.id, admin) })

    case 'resend':
      return NextResponse.json({ success: true, result: await resendDelivery(body.id) })
  }
  return fail(400, 'Ação desconhecida')
}
