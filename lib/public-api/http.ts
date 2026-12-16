import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'

// Adaptador HTTP da API pública: token, limite por minuto, log e formato de erro.

export const RATE_LIMIT_PER_MINUTE = 120

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public headers: Record<string, string> = {}) {
    super(message)
  }
}

export const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found`)
export const badRequest = (message: string) => new ApiError(400, 'bad_request', message)

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

type Handler<P> = (req: NextRequest, params: P) => Promise<unknown>

export function publicRoute<P = {}>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: { params: P }) => {
    const started = Date.now()
    let tokenId: string | null = null
    let res: NextResponse
    try {
      tokenId = await authenticate(req)
      res = NextResponse.json(await handler(req, ctx?.params ?? ({} as P)))
    } catch (e) {
      tokenId = tokenId ?? (e as any)?.tokenId ?? null
      const err = e instanceof ApiError ? e : new ApiError(500, 'internal_error', 'Internal error')
      if (!(e instanceof ApiError)) console.error('public api error:', e)
      res = NextResponse.json({ error: { code: err.code, message: err.message } }, { status: err.status, headers: err.headers })
    }
    const url = new URL(req.url)
    await Promise.all([
      supabaseServer.from('api_request_log').insert({
        token_id: tokenId,
        method: req.method,
        path: url.pathname,
        query: url.search.slice(1) || null,
        status: res.status,
        duration_ms: Date.now() - started,
      }),
      tokenId ? supabaseServer.from('api_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', tokenId) : null,
    ])
    return res
  }
}

async function authenticate(req: NextRequest): Promise<string> {
  const match = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)
  if (!match) throw new ApiError(401, 'unauthorized', 'Missing Authorization: Bearer <token>')

  const { data: token } = await supabaseServer
    .from('api_tokens')
    .select('id, revoked_at')
    .eq('token_hash', sha256(match[1]))
    .maybeSingle()
  if (!token || token.revoked_at) throw new ApiError(401, 'unauthorized', 'Invalid or revoked token')

  // ponytail: contagem no próprio log (1 query por requisição); trocar por contador em memória/Redis se o volume crescer
  const { data } = await supabaseServer.rpc('api_token_recent_requests', { p_token: token.id })
  const recent = data?.[0]
  if (recent && Number(recent.n) >= RATE_LIMIT_PER_MINUTE) {
    const retryAfter = Math.max(1, Math.ceil(60 - (Date.now() - new Date(recent.oldest).getTime()) / 1000))
    // devolve o id para a requisição barrada também entrar no log do token
    throw Object.assign(new ApiError(429, 'rate_limited', `Limit of ${RATE_LIMIT_PER_MINUTE} requests per minute`, { 'Retry-After': String(retryAfter) }), { tokenId: token.id })
  }
  return token.id
}

export type ListParams = { limit: number; offset: number; updatedSince: string | null }

export function listParams(req: NextRequest): ListParams {
  const sp = req.nextUrl.searchParams
  const limit = sp.has('limit') ? Number(sp.get('limit')) : 100
  const offset = sp.has('offset') ? Number(sp.get('offset')) : 0
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw badRequest('limit must be an integer from 1 to 500')
  if (!Number.isInteger(offset) || offset < 0) throw badRequest('offset must be a non-negative integer')
  return { limit, offset, updatedSince: isoParam(req, 'updatedSince') }
}

export function isoParam(req: NextRequest, name: string): string | null {
  const v = req.nextUrl.searchParams.get(name)
  if (!v) return null
  const d = new Date(v)
  if (isNaN(d.getTime())) throw badRequest(`${name} must be an ISO 8601 date or instant`)
  return d.toISOString()
}

export function dayParam(req: NextRequest, name: string): string | null {
  const v = req.nextUrl.searchParams.get(name)
  if (!v) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(new Date(v).getTime())) throw badRequest(`${name} must be YYYY-MM-DD`)
  return v
}

/** Pagina uma lista já filtrada, no formato { data, total, limit, offset }. */
export function page<T extends { updatedAt?: string | null }>(items: T[], p: ListParams) {
  const filtered = p.updatedSince ? items.filter(i => i.updatedAt && i.updatedAt >= p.updatedSince!) : items
  return { data: filtered.slice(p.offset, p.offset + p.limit), total: filtered.length, limit: p.limit, offset: p.offset }
}
