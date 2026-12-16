// Sessão conferida no servidor (SEG-1): cookie httpOnly com { id, role, exp } assinado em
// HMAC-SHA256. Usa Web Crypto para rodar igual no middleware (edge) e nas rotas (node).
// A chave é SESSION_SECRET se existir; senão a service role key, que só o servidor tem.

export const SESSION_COOKIE = 'pm_session'
export const SESSION_TTL_S = 12 * 60 * 60

export type SessionClaims = { id: string; role: string; exp: number }

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_TTL_S,
}

const enc = new TextEncoder()
const toB64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...Array.from(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64url = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'))

function hmacKey() {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  return crypto.subtle.importKey('raw', enc.encode(`session:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function signSession(user: { id: string; role: string }): Promise<string> {
  const claims: SessionClaims = { id: user.id, role: user.role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S }
  const payload = toB64url(enc.encode(JSON.stringify(claims)))
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(payload))
  return `${payload}.${toB64url(new Uint8Array(sig))}`
}

export async function verifySession(token: string | null | undefined): Promise<SessionClaims | null> {
  const [payload, sig] = (token || '').split('.')
  if (!payload || !sig) return null
  try {
    const sigBytes = Uint8Array.from(fromB64url(sig), c => c.charCodeAt(0))
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(), sigBytes, enc.encode(payload)))) return null
    const claims = JSON.parse(fromB64url(payload)) as SessionClaims
    return claims.exp > Date.now() / 1000 ? claims : null
  } catch {
    return null
  }
}
