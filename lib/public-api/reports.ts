import { NextRequest } from 'next/server'
import { GET as dashboardStats } from '@/app/api/dashboard/stats/route'
import { GET as allocationsReport } from '@/app/api/reports/allocations/route'
import { GET as machineHistoryReport } from '@/app/api/reports/machine-history/route'
import { GET as refuelingControlReport } from '@/app/api/reports/refueling-control/route'
import { GET as maintenanceTimeReport } from '@/app/api/reports/maintenance-time/route'
import { GET as allocationCreditsReport } from '@/app/api/reports/allocation-credits/route'
import { GET as backchargesReport } from '@/app/api/reports/backcharges/route'
import { GET as eventsBySiteReport } from '@/app/api/reports/events-by-site/route'
import { ApiError, badRequest, dayParam, notFound } from './http'

// ponytail: a API chama os mesmos handlers que a tela de relatórios usa, então regras e totais são
// os do PDF/Excel por construção. Se um relatório ganhar regra só no gerador de PDF, ela precisa
// descer para a rota interna.

type Internal = (req: NextRequest) => Promise<Response>

const REPORTS: Record<string, { handler: Internal; params: (from: string, to: string, all: boolean) => Record<string, string>; passthrough?: string[] }> = {
  'allocations': { handler: allocationsReport, params: (_f, t, all) => ({ dateTo: t, allPeriod: String(all) }) },
  'machine-history': { handler: machineHistoryReport, params: (f, t, all) => ({ dateFrom: f, dateTo: t, allPeriod: String(all) }), passthrough: ['machineId'] },
  'refueling-control': {
    handler: refuelingControlReport,
    params: (f, t, all) => (all ? { start_date: '1970-01-01', end_date: '2999-12-31T23:59:59.999Z' } : { start_date: f, end_date: `${t}T23:59:59.999Z` }),
  },
  'maintenance-time': { handler: maintenanceTimeReport, params: (f, t, all) => ({ dateFrom: f, dateTo: t, allPeriod: String(all) }), passthrough: ['provider', 'maintenanceCategory'] },
  'allocation-credits': { handler: allocationCreditsReport, params: (f, t, all) => ({ dateFrom: f, dateTo: t, allPeriod: String(all) }) },
  'backcharges': { handler: backchargesReport, params: (f, t, all) => ({ dateFrom: f, dateTo: t, allPeriod: String(all) }) },
  'events-by-site': { handler: eventsBySiteReport, params: (f, t, all) => ({ dateFrom: f, dateTo: t, allPeriod: String(all) }), passthrough: ['siteIds'] },
}

export const REPORT_NAMES = Object.keys(REPORTS)

// Dado de usuário além de id e nome não sai na API pública.
const DROP = new Set(['success', 'email', 'telefone', 'pin_hash', 'phone'])
const RENAME: Record<string, string> = { nome: 'name', ativo: 'active', notas: 'notes', titulo: 'title', mensagem: 'message', gera_backcharge: 'generatesBackcharge' }
const camel = (k: string) => RENAME[k] ?? k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())

export function toPublicJson(v: any): any {
  if (Array.isArray(v)) return v.map(toPublicJson)
  if (v && typeof v === 'object') {
    const out: Record<string, any> = {}
    for (const [k, val] of Object.entries(v)) if (!DROP.has(k)) out[camel(k)] = toPublicJson(val)
    return out
  }
  return v
}

async function callInternal(handler: Internal, params: Record<string, string>) {
  const url = new URL('http://internal/report')
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await handler(new NextRequest(url))
  const body = await res.json()
  if (res.status === 400) throw badRequest(body.message || 'Invalid parameters')
  if (!res.ok || body.success === false) throw new ApiError(500, 'internal_error', 'Report failed')
  return body
}

export async function getReport(req: NextRequest, name: string) {
  const report = REPORTS[name]
  if (!report) throw notFound(`Report '${name}'`)
  const sp = req.nextUrl.searchParams
  const allPeriod = sp.get('allPeriod') === 'true'
  const today = new Date().toISOString().split('T')[0]
  const from = dayParam(req, 'from') ?? (allPeriod ? '1970-01-01' : null)
  const to = dayParam(req, 'to') ?? today
  // o relatório de alocações é uma foto no fim de `to`; os demais precisam do intervalo
  if (!from && name !== 'allocations') throw badRequest('from is required unless allPeriod=true')
  const params = report.params(from ?? to, to, allPeriod)
  for (const k of report.passthrough ?? []) if (sp.get(k)) params[k] = sp.get(k)!
  const body = await callInternal(report.handler, params)
  return { report: name, from: allPeriod ? null : from ?? null, to: allPeriod ? null : to, allPeriod, ...toPublicJson(body) }
}

export async function getDashboard() {
  const res = await dashboardStats()
  const body = await res.json()
  if (!body.success) throw new ApiError(500, 'internal_error', 'Dashboard failed')
  return { ...body.stats, calculatedAt: new Date().toISOString() }
}
