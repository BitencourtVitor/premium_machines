import { createHmac } from 'crypto'
import { supabaseServer } from '@/lib/supabase-server'

// Entrega do webhook de saída. As gravações só enfileiram (trigger -> webhook_outbox); quem envia é
// runDispatch, chamado pelo pg_cron a cada 10 s. A entrega nunca atrasa nem derruba a gravação.

export const MAX_ATTEMPTS = 8
export const TIMEOUT_MS = 10_000
export const FIRST_RETRY_SECONDS = 30

export const WEBHOOK_EVENTS = [
  'site.created', 'site.updated', 'site.deleted',
  'machine.created', 'machine.updated', 'machine.deleted',
  'allocation_event.created', 'allocation_event.updated', 'allocation_event.approved',
  'allocation_event.rejected', 'allocation_event.deleted',
  'supplier.changed', 'machine_type.changed', 'refueling.changed',
] as const

export const sign = (secret: string, body: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

/** Espera antes da próxima tentativa, depois de `attempts` tentativas falhas: 30 s, 60 s, 120 s... */
export const retryDelaySeconds = (attempts: number) => FIRST_RETRY_SECONDS * 2 ** (attempts - 1)

type Delivery = { id: string; endpoint_id: string; event: string; body: string; attempts: number }

export async function deliver(d: Delivery, endpoint: { url: string; secret: string }) {
  const attempt = d.attempts + 1
  const started = Date.now()
  let statusCode: number | null = null
  let error: string | null = null
  try {
    const res = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'PremiumMachines-Webhook/1',
        'X-Machines-Signature': sign(endpoint.secret, d.body),
        'X-Machines-Event': d.event,
        'X-Machines-Delivery': d.id,
        'X-Machines-Timestamp': new Date().toISOString(),
      },
      body: d.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'manual',
      cache: 'no-store',
    })
    statusCode = res.status
    await res.body?.cancel().catch(() => {})
  } catch (e: any) {
    error = e?.name === 'TimeoutError' ? `No response in ${TIMEOUT_MS / 1000}s` : String(e?.message || e).slice(0, 300)
  }
  const ok = statusCode !== null && statusCode >= 200 && statusCode < 300
  const durationMs = Date.now() - started

  await supabaseServer.from('webhook_attempts').insert({
    delivery_id: d.id, attempt, status_code: statusCode, duration_ms: durationMs, error,
  })
  await supabaseServer.from('webhook_deliveries').update(
    ok
      ? { status: 'delivered', attempts: attempt, last_status_code: statusCode, delivered_at: new Date().toISOString(), locked_until: null }
      : {
          status: attempt >= MAX_ATTEMPTS ? 'failed' : 'pending',
          attempts: attempt,
          last_status_code: statusCode,
          next_attempt_at: new Date(Date.now() + retryDelaySeconds(attempt) * 1000).toISOString(),
          locked_until: null,
        }
  ).eq('id', d.id)
  return { ok, statusCode, durationMs, error }
}

async function endpointsById(ids: string[]) {
  const { data } = await supabaseServer.from('webhook_endpoints').select('id, url, secret').in('id', ids)
  return new Map((data || []).map(e => [e.id, e]))
}

/** Espalha a fila em entregas e envia as que venceram. Seguro rodar em paralelo (skip locked). */
export async function runDispatch(limit = 20) {
  const { data: due, error } = await supabaseServer.rpc('webhook_claim', { p_limit: limit })
  if (error) throw new Error(error.message)
  if (!due?.length) return { sent: 0 }
  const endpoints = await endpointsById(Array.from(new Set(due.map((d: Delivery) => d.endpoint_id))))
  const results = await Promise.all(due.map((d: Delivery) => {
    const ep = endpoints.get(d.endpoint_id)
    return ep ? deliver(d, ep) : null
  }))
  return { sent: results.filter(Boolean).length, delivered: results.filter(r => r?.ok).length }
}

/** Botão "Enviar teste": cria uma entrega ping só para este endpoint e envia na hora. */
export async function sendPing(endpointId: string, changedBy: { id: string; name: string }) {
  const body = JSON.stringify({
    event: 'ping',
    occurredAt: new Date().toISOString(),
    resource: { type: 'ping', id: null },
    related: {},
    changedBy,
  })
  const { data: d, error } = await supabaseServer
    .from('webhook_deliveries')
    .insert({ endpoint_id: endpointId, event: 'ping', body, locked_until: new Date(Date.now() + 60_000).toISOString() })
    .select('id, endpoint_id, event, body, attempts')
    .single()
  if (error || !d) throw new Error(error?.message || 'insert failed')
  const ep = (await endpointsById([endpointId])).get(endpointId)!
  return deliver(d, ep)
}

/** Reenvio manual de uma entrega (falha ou não): uma tentativa agora, com o mesmo corpo e o mesmo id. */
export async function resendDelivery(deliveryId: string) {
  const { data: d } = await supabaseServer
    .from('webhook_deliveries').select('id, endpoint_id, event, body, attempts').eq('id', deliveryId).single()
  if (!d) throw new Error('delivery not found')
  const ep = (await endpointsById([d.endpoint_id])).get(d.endpoint_id)
  if (!ep) throw new Error('endpoint not found')
  return deliver(d, ep)
}
