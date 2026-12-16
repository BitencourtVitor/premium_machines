'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

const SESSION_KEY = 'premium_machines_session'
const LAST_ACTIVITY_KEY = 'premium_machines_last_activity'
const INACTIVITY_LIMIT_MS = 30 * 60 * 1000

export default function SessionTimeoutWatcher() {
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (typeof window === 'undefined') return

    const isAuthPage = pathname === '/login'

    const updateActivity = () => {
      const session = localStorage.getItem(SESSION_KEY)
      if (!session) return
      localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString())
    }

    const handleActivity = () => {
      if (document.visibilityState === 'visible') {
        updateActivity()
      }
    }

    const checkTimeout = () => {
      const session = localStorage.getItem(SESSION_KEY)
      if (!session) return

      const lastActivityRaw = localStorage.getItem(LAST_ACTIVITY_KEY)
      const lastActivity = lastActivityRaw ? parseInt(lastActivityRaw, 10) : 0

      if (!lastActivity) {
        updateActivity()
        return
      }

      const now = Date.now()
      if (now - lastActivity >= INACTIVITY_LIMIT_MS) {
        localStorage.removeItem(SESSION_KEY)
        localStorage.removeItem(LAST_ACTIVITY_KEY)
        if (typeof fetch === 'function') fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
        if (!isAuthPage) {
          router.push('/login')
        }
      }
    }

    // Sessão do servidor vencida ou ausente (ex.: login feito antes do cookie existir): o
    // middleware responde 401 com x-session-required, e aqui a tela volta para o login.
    const w = window as Window & { __pmFetchPatched?: boolean }
    if (!w.__pmFetchPatched && typeof window.fetch === 'function') {
      w.__pmFetchPatched = true
      const originalFetch = window.fetch.bind(window)
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        const res = await originalFetch(...args)
        if (res.status === 401 && res.headers.get('x-session-required') && window.location.pathname !== '/login') {
          localStorage.removeItem(SESSION_KEY)
          localStorage.removeItem(LAST_ACTIVITY_KEY)
          window.location.href = '/login'
        }
        return res
      }
    }

    const windowEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ]

    const documentEvents: (keyof DocumentEventMap)[] = [
      'visibilitychange',
    ]

    windowEvents.forEach(eventName => {
      window.addEventListener(eventName, handleActivity)
    })

    documentEvents.forEach(eventName => {
      document.addEventListener(eventName, handleActivity)
    })

    checkTimeout()
    const intervalId = window.setInterval(checkTimeout, 60 * 1000)

    return () => {
      windowEvents.forEach(eventName => {
        window.removeEventListener(eventName, handleActivity)
      })

      documentEvents.forEach(eventName => {
        document.removeEventListener(eventName, handleActivity)
      })
      window.clearInterval(intervalId)
    }
  }, [pathname, router])

  return null
}
