import { NextRequest, NextResponse } from 'next/server'

// SISTEMA SUSPENSO: toda página mostra /suspended e nenhuma rota interna de /api executa.
// Exceção: a API pública (/api/public) segue no ar, com o Bearer token próprio de cada rota.
// Para reativar o sistema, voltar este arquivo à versão que confere a sessão (commit dd692f1).
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (pathname.startsWith('/api/public/')) return NextResponse.next()
  if (!/^\/api(\/|$)/.test(pathname)) return NextResponse.rewrite(new URL('/suspended', req.url))

  // 401 com x-session-required faz as abas já abertas saírem da tela e caírem na suspensão
  return NextResponse.json(
    { success: false, code: 'suspended', message: 'Premium Machines is suspended' },
    { status: 401, headers: { 'x-session-required': '1' } }
  )
}

// Fora do bloqueio, só os arquivos estáticos que a tela usa (ancorado no início: /api nunca escapa).
export const config = {
  matcher: '/((?!_next/static/|premium_logo_vetorizado|icon_machines_|manifest\\.json).*)',
}
