import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'System suspended | Premium Machines' }

// Única tela no ar enquanto o sistema está suspenso (ver middleware.ts).
export default function SuspendedPage() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-8 p-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/premium_logo_vetorizado.png" alt="Premium" className="h-16 w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/premium_logo_vetorizado_white.png" alt="Premium" className="h-16 w-auto hidden dark:block" />
      <div className="space-y-3 max-w-md">
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">System suspended</h1>
        <p className="text-gray-600 dark:text-gray-300">Premium Machines is suspended and is not available.</p>
      </div>
      <div lang="pt-BR" className="space-y-1 max-w-md text-sm text-gray-500 dark:text-gray-400">
        <p className="font-semibold">Sistema suspenso</p>
        <p>O Premium Machines está suspenso e não está disponível.</p>
      </div>
    </main>
  )
}
