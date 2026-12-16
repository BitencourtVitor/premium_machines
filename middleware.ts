import { NextRequest, NextResponse } from 'next/server'
import { SESSION_COOKIE, SESSION_TTL_S, sessionCookieOptions, signSession, verifySession } from '@/lib/sessionToken'

// SEG-1: toda rota de /api exige a sessão assinada emitida no login, salvo as abaixo.
const OPEN: Array<[method: string, path: RegExp]> = [
  ['*', /^\/api\/auth\/(login|logout)$/],
  ['GET', /^\/api\/auth\/users$/], // lista de usuários da tela de login
  ['GET', /^\/api\/suppliers$/], // fornecedores da tela de login (usuário fornecedor)
  ['*', /^\/api\/public\//], // API pública: Bearer token próprio
  ['*', /^\/api\/internal\//], // despacho do webhook: segredo próprio
  ['*', /^\/api\/admin\/api-access$/], // Acesso à API: ticket próprio (PIN do admin)
]

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const isOpen = OPEN.some(([method, path]) => (method === '*' || method === req.method) && path.test(pathname))
  if (req.method === 'OPTIONS' || isOpen) return NextResponse.next()

  const claims = await verifySession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!claims) {
    // o cabeçalho avisa o navegador (SessionTimeoutWatcher) para voltar ao login
    return NextResponse.json(
      { success: false, message: 'Sessão expirada. Entre novamente.' },
      { status: 401, headers: { 'x-session-required': '1' } }
    )
  }

  const res = NextResponse.next()
  // renovação deslizante: passou da metade do prazo, emite um cookie novo
  if (claims.exp - Date.now() / 1000 < SESSION_TTL_S / 2) {
    res.cookies.set(SESSION_COOKIE, await signSession(claims), sessionCookieOptions)
  }
  return res
}

export const config = { matcher: '/api/:path*' }
