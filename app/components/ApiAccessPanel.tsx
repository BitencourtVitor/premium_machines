'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import PinInput from './PinInput'
import { formatWithSystemTimezone } from '@/lib/timezone'

// Configurações > Acesso à API: tokens da API pública, log de requisições, webhooks e entregas.
// Só admin/dev. O PIN destrava a tela por 30 minutos (ticket assinado no servidor).

const API = '/api/admin/api-access'
const card = 'rounded-2xl border border-gray-100 dark:border-gray-700 p-4 space-y-3'
const btn = 'px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50'
const input = 'w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white'
const when = (v: string | null) => (v ? formatWithSystemTimezone(v) : '-')

function Secret({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  return (
    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 space-y-2">
      <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">{label} Copie agora: ele não aparece de novo.</p>
      <div className="flex gap-2">
        <code className="flex-1 break-all text-xs bg-white dark:bg-gray-900 rounded p-2 text-gray-900 dark:text-gray-100">{value}</code>
        <button className={`${btn} bg-amber-600 text-white`} onClick={() => navigator.clipboard.writeText(value)}>Copiar</button>
        <button className={`${btn} bg-gray-200 dark:bg-gray-700 dark:text-gray-200`} onClick={onClose}>Fechar</button>
      </div>
    </div>
  )
}

export default function ApiAccessPanel({ userId }: { userId: string }) {
  const [ticket, setTicket] = useState<string | null>(null)
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<{ label: string; value: string } | null>(null)
  const [tokenName, setTokenName] = useState('')
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<string[]>([])
  const [logToken, setLogToken] = useState('')
  const [openDelivery, setOpenDelivery] = useState<string | null>(null)

  const load = useCallback(async (t = ticket) => {
    if (!t) return
    const res = await fetch(`${API}${logToken ? `?tokenId=${logToken}` : ''}`, { headers: { 'x-admin-ticket': t }, cache: 'no-store' })
    const json = await res.json()
    if (res.status === 401) { setTicket(null); setError(json.message); return }
    setData(json)
  }, [ticket, logToken])

  useEffect(() => { load() }, [load])

  const act = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-ticket': ticket || '' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) { setError(json.message || 'Erro'); if (res.status === 401) setTicket(null); return null }
      await load()
      return json
    } finally {
      setBusy(false)
    }
  }

  const unlock = async (pin: string) => {
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'unlock', userId, pin }) })
    const json = await res.json()
    if (json.success) { setTicket(json.ticket); setError(null); load(json.ticket) } else setError(json.message)
  }

  if (!ticket) {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-lg md:text-xl font-bold text-gray-900 dark:text-white">Acesso à API</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">Confirme seu PIN para gerenciar tokens e webhooks.</p>
        </div>
        <PinInput length={6} onComplete={unlock} />
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    )
  }

  const tokens: any[] = data?.tokens || []
  const tokenLabel = (id: string | null) => tokens.find(t => t.id === id)?.name || (id ? id.slice(0, 8) : 'sem token')

  return (
    <div className="space-y-6 text-sm text-gray-700 dark:text-gray-300">
      <div>
        <h3 className="text-lg md:text-xl font-bold text-gray-900 dark:text-white">Acesso à API</h3>
        <p className="text-gray-500 dark:text-gray-400">
          API pública somente leitura em <code>/api/public/v1</code>. Documentação: <code>docs/api-publica.md</code>.
        </p>
      </div>
      {error && <p className="text-red-600">{error}</p>}
      {shown && <Secret label={shown.label} value={shown.value} onClose={() => setShown(null)} />}

      {/* Tokens */}
      <section className={card}>
        <h4 className="font-bold text-gray-900 dark:text-white">Tokens</h4>
        <form className="flex gap-2" onSubmit={async e => {
          e.preventDefault()
          const r = await act({ action: 'createToken', name: tokenName })
          if (r) { setShown({ label: 'Token criado.', value: r.token }); setTokenName('') }
        }}>
          <input className={input} placeholder="Nome (ex.: BOR produção)" value={tokenName} onChange={e => setTokenName(e.target.value)} />
          <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !tokenName.trim()}>Gerar token</button>
        </form>
        <table className="w-full text-xs">
          <thead><tr className="text-left text-gray-400"><th>Nome</th><th>Prefixo</th><th>Criado</th><th>Último uso</th><th /></tr></thead>
          <tbody>
            {tokens.map(t => (
              <tr key={t.id} className="border-t border-gray-100 dark:border-gray-700">
                <td className="py-1.5">{t.name}{t.revoked_at && <span className="ml-1 text-red-500">(revogado)</span>}</td>
                <td><code>{t.token_prefix}…</code></td>
                <td>{when(t.created_at)}</td>
                <td>{when(t.last_used_at)}</td>
                <td className="text-right">
                  {!t.revoked_at && (
                    <button className={`${btn} text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20`} disabled={busy}
                      onClick={() => confirm(`Revogar o token "${t.name}"? Quem usa ele perde o acesso na hora.`) && act({ action: 'revokeToken', id: t.id })}>
                      Revogar
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!tokens.length && <tr><td colSpan={5} className="py-2 text-gray-400">Nenhum token.</td></tr>}
          </tbody>
        </table>
      </section>

      {/* Log */}
      <section className={card}>
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-bold text-gray-900 dark:text-white">Log de requisições</h4>
          <div className="flex gap-2">
            <select className={`${input} w-auto`} value={logToken} onChange={e => setLogToken(e.target.value)}>
              <option value="">Todos os tokens</option>
              {tokens.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button className={`${btn} bg-gray-100 dark:bg-gray-700`} onClick={() => load()}>Atualizar</button>
          </div>
        </div>
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-400"><th>Quando</th><th>Token</th><th>Requisição</th><th>Status</th><th>ms</th></tr></thead>
            <tbody>
              {(data?.logs || []).map((l: any) => (
                <tr key={l.id} className="border-t border-gray-100 dark:border-gray-700">
                  <td className="py-1 whitespace-nowrap">{when(l.created_at)}</td>
                  <td>{tokenLabel(l.token_id)}</td>
                  <td className="break-all"><code>{l.method} {l.path}{l.query ? `?${l.query}` : ''}</code></td>
                  <td className={l.status >= 400 ? 'text-red-600' : 'text-green-600'}>{l.status}</td>
                  <td>{l.duration_ms}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Webhooks */}
      <section className={card}>
        <h4 className="font-bold text-gray-900 dark:text-white">Webhooks</h4>
        <form className="space-y-2" onSubmit={async e => {
          e.preventDefault()
          const r = await act({ action: 'createEndpoint', url, events })
          if (r) { setShown({ label: 'Segredo do webhook criado.', value: r.secret }); setUrl(''); setEvents([]) }
        }}>
          <input className={input} placeholder="https://..." value={url} onChange={e => setUrl(e.target.value)} />
          <details>
            <summary className="cursor-pointer text-xs text-gray-500">Eventos: {events.length ? `${events.length} selecionados` : 'todos'}</summary>
            <div className="grid grid-cols-2 gap-1 pt-2">
              {(data?.events || []).map((ev: string) => (
                <label key={ev} className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={events.includes(ev)}
                    onChange={e => setEvents(e.target.checked ? [...events, ev] : events.filter(x => x !== ev))} />
                  {ev}
                </label>
              ))}
            </div>
          </details>
          <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !url.startsWith('https://')}>Cadastrar webhook</button>
        </form>
        {(data?.endpoints || []).map((ep: any) => (
          <div key={ep.id} className="border-t border-gray-100 dark:border-gray-700 pt-2 flex flex-wrap items-center gap-2">
            <code className="flex-1 break-all text-xs">{ep.url}</code>
            <span className="text-xs text-gray-500">{ep.events?.length ? ep.events.join(', ') : 'todos os eventos'}</span>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={ep.enabled} disabled={busy} onChange={e => act({ action: 'updateEndpoint', id: ep.id, enabled: e.target.checked })} />
              Ligado
            </label>
            <button className={`${btn} bg-gray-100 dark:bg-gray-700`} disabled={busy} onClick={() => act({ action: 'ping', id: ep.id })}>Enviar teste</button>
            <button className={`${btn} text-red-600`} disabled={busy}
              onClick={() => confirm('Excluir este webhook e o histórico de entregas dele?') && act({ action: 'deleteEndpoint', id: ep.id })}>Excluir</button>
          </div>
        ))}
      </section>

      {/* Entregas */}
      <section className={card}>
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-gray-900 dark:text-white">Entregas</h4>
          <button className={`${btn} bg-gray-100 dark:bg-gray-700`} onClick={() => load()}>Atualizar</button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-400"><th>Criada</th><th>Evento</th><th>Status</th><th>Tentativas</th><th>HTTP</th><th /></tr></thead>
            <tbody>
              {(data?.deliveries || []).map((d: any) => (
                <Fragment key={d.id}>
                  <tr className="border-t border-gray-100 dark:border-gray-700 cursor-pointer" onClick={() => setOpenDelivery(openDelivery === d.id ? null : d.id)}>
                    <td className="py-1 whitespace-nowrap">{when(d.created_at)}</td>
                    <td>{d.event}</td>
                    <td className={d.status === 'delivered' ? 'text-green-600' : d.status === 'failed' ? 'text-red-600' : 'text-amber-600'}>
                      {d.status === 'delivered' ? 'entregue' : d.status === 'failed' ? 'falhou' : 'pendente'}
                    </td>
                    <td>{d.attempts}</td>
                    <td>{d.last_status_code ?? '-'}</td>
                    <td className="text-right">
                      {d.status === 'failed' && (
                        <button className={`${btn} bg-gray-100 dark:bg-gray-700`} disabled={busy}
                          onClick={e => { e.stopPropagation(); act({ action: 'resend', id: d.id }) }}>Reenviar</button>
                      )}
                    </td>
                  </tr>
                  {openDelivery === d.id && (d.webhook_attempts || [])
                    .sort((a: any, b: any) => a.attempt - b.attempt)
                    .map((a: any) => (
                      <tr key={`${d.id}-${a.attempt}`} className="text-gray-500">
                        <td className="pl-4">tentativa {a.attempt}</td>
                        <td>{when(a.created_at)}</td>
                        <td>{a.status_code ?? a.error ?? '-'}</td>
                        <td colSpan={3}>{a.duration_ms} ms</td>
                      </tr>
                    ))}
                </Fragment>
              ))}
              {!data?.deliveries?.length && <tr><td colSpan={6} className="py-2 text-gray-400">Nenhuma entrega.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
