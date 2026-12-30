import { NextRequest, NextResponse } from 'next/server'

// SISTEMA SUSPENSO: toda página mostra /suspended e nenhuma rota de /api executa, nem a pública.
// Código e dados continuam intactos. Para reativar, reverter o commit que trouxe este arquivo
// (volta o middleware que confere a sessão).
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (!/^\/api(\/|$)/.test(pathname)) return NextResponse.rewrite(new URL('/suspended', req.url))

  const code = 'suspended'
  const message = 'Premium Machines is suspended'
  if (pathname.startsWith('/api/public/')) {
    return NextResponse.json({ error: { code, message } }, { status: 503 })
  }
  // 401 com x-session-required faz as abas já abertas saírem da tela e caírem na suspensão
  return NextResponse.json({ success: false, code, message }, { status: 401, headers: { 'x-session-required': '1' } })
}

// Fora do bloqueio, só os arquivos estáticos que a tela usa (ancorado no início: /api nunca escapa).
export const config = {
  matcher: '/((?!_next/static/|premium_logo_vetorizado|icon_machines_|manifest\\.json).*)',
}
