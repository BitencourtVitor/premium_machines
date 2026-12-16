import { createHmac, timingSafeEqual } from 'crypto'

// O servidor não tem sessão (o login vive no localStorage). Para a tela de acesso à API, o admin
// confirma o PIN uma vez e recebe um ticket assinado de 30 minutos, exigido em toda chamada.

const TTL_MS = 30 * 60 * 1000
const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const mac = (payload: string) => createHmac('sha256', key()).update(`api-access:${payload}`).digest('base64url')

export function issueTicket(user: { id: string; nome: string }) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, name: user.nome, exp: Date.now() + TTL_MS })).toString('base64url')
  return `${payload}.${mac(payload)}`
}

export function readTicket(ticket: string | null): { id: string; name: string } | null {
  const [payload, sig] = (ticket || '').split('.')
  if (!payload || !sig) return null
  const expected = Buffer.from(mac(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString())
  return data.exp > Date.now() ? { id: data.id, name: data.name } : null
}
