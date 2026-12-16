import { buildHistoricalSiteAllocations } from '@/lib/allocation/queries'
import { buildPeriods, groupEventsByMachine, Period, stableUuid } from './periods'
import { buildMachinePeriods, getDayPeriod } from '@/lib/calendar/machineCalendar'
import { SiteDayStatus, siteDayStatus, utcDateStr } from '@/lib/calendar/siteCalendar'

// Compara, dia a dia, os períodos de GET /allocations com o que os dois calendários das telas
// pintam (MachineHistoryCalendar e a aba "Calendário de Uso" do SiteDetailsModal), sobre os mesmos
// eventos. O lado "API" só olha para os períodos; o lado "tela" só usa as funções dos calendários.

const addDay = (d: string) => new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000).toISOString().split('T')[0]
const covers = (p: Period, d: string, today: string) => d >= p.start && d <= (p.actualEnd ?? today)

/** Cor do dia segundo a API: trânsito > manutenção > excedida > alocada. */
function apiDayStatus(alloc: Period, machinePeriods: Period[], d: string, today: string): SiteDayStatus {
  if (machinePeriods.some(p => p.kind === 'transit' && covers(p, d, today))) return 'in-transit'
  if (machinePeriods.some(p => (p.kind === 'maintenance' || p.kind === 'downtime') && covers(p, d, today))) return 'maintenance'
  if (alloc.plannedEnd && d > alloc.plannedEnd) return 'working-exceeded'
  return 'working'
}

export type CompareReport = {
  periods: number
  daysChecked: number
  /** a API discorda das duas telas: isto é defeito da API */
  apiOnly: Record<string, { count: number; examples: string[] }>
  /** as duas telas discordam entre si naquele dia e a API segue uma delas */
  screensDisagree: Record<string, { count: number; examples: string[] }>
  /** períodos se sobrepõem e a tela escolhe outra cor; o período da API existe na lista do calendário */
  overlapColor: Record<string, { count: number; examples: string[] }>
  /** períodos de manutenção/trânsito da API iguais aos do calendário da máquina */
  machinePeriodsIdentical: boolean
}

const fromMachineCalendar = (t: string | undefined): SiteDayStatus =>
  t === 'transit' ? 'in-transit' : t === 'maintenance' ? 'maintenance' : t === 'allocated' ? 'working' : 'not-allocated'
const sameColor = (a: SiteDayStatus, b: SiteDayStatus) =>
  a === b || (a.startsWith('working') && b.startsWith('working'))

export function compareWithCalendars(input: { machines: any[]; sites: any[]; events: any[]; rates: any[]; now?: Date }): CompareReport {
  const now = input.now ?? new Date()
  const today = utcDateStr(now)
  const periods = buildPeriods({ ...input, now })
  const screenByMachine = groupEventsByMachine([...input.events].reverse())
  const report: CompareReport = { periods: periods.length, daysChecked: 0, apiOnly: {}, screensDisagree: {}, overlapColor: {}, machinePeriodsIdentical: true }
  const miss = (kind: string, example: string, otherScreenAgrees: boolean | 'overlap') => {
    const bucket = otherScreenAgrees === 'overlap' ? report.overlapColor : otherScreenAgrees ? report.screensDisagree : report.apiOnly
    const m = (bucket[kind] ||= { count: 0, examples: [] })
    m.count++
    if (m.examples.length < 5) m.examples.push(example)
  }
  const machinesKnown = new Set(input.machines.map(m => m.id))
  const byMachine = new Map<string, Period[]>()
  for (const p of periods) byMachine.set(p.machineId, [...(byMachine.get(p.machineId) || []), p])

  // Vencimento que a tela da obra marca (getExpirationDate): planned_end_date || end_date da lista
  const screenExpiration = new Map<string, string | null>()
  for (const siteId of Array.from(new Set(input.events.map(e => e.site_id).filter(Boolean)))) {
    for (const r of buildHistoricalSiteAllocations(siteId, input.events, input.machines)) {
      const v = r.planned_end_date || r.end_date
      screenExpiration.set(stableUuid(`allocation:${r.allocation_event_id}:${siteId}`), v ? utcDateStr(v) : null)
    }
  }

  // 1. Calendário da obra: cada dia de cada alocação
  for (const a of periods.filter(p => p.kind === 'allocation')) {
    const events = screenByMachine.get(a.machineId) || []
    const mine = byMachine.get(a.machineId) || []
    const expiration = screenExpiration.get(a.id) ?? null
    const machinePeriods = buildMachinePeriods(events)
    for (let d = a.start; d <= (a.actualEnd ?? today) && d <= today; d = addDay(d)) {
      report.daysChecked++
      const screen = siteDayStatus(d, a.machineId, events, a.siteId, expiration, utcDateStr).status
      const api = apiDayStatus(a, mine, d, today)
      if (screen === api) continue
      const example = `${a.machineId} ${d} (período ${a.id})`
      if (screen === 'working' && api === 'working-exceeded' && expiration !== a.plannedEnd) {
        // a tela da obra troca o fim planejado pelo fim real quando a alocação encerra
        miss('obra: vencimento (tela usa o fim real, API o planejado)', example, true)
      } else {
        const listed = machinePeriods.some(p => fromMachineCalendar(p.type) === api && d >= p.start && d <= (p.end ?? today))
        miss(`obra: tela=${screen} api=${api}`, example,
          sameColor(fromMachineCalendar(getDayPeriod(d, machinePeriods, today)?.type), api) || (listed ? 'overlap' : false))
      }
    }
  }

  // 2. Dias que a tela da obra pinta como alocados precisam estar dentro de um período da API
  // 3. Calendário da máquina: mesmo dia, mesma situação
  for (const [machineId, events] of Array.from(screenByMachine.entries())) {
    const mine = byMachine.get(machineId) || []
    const allocs = mine.filter(p => p.kind === 'allocation')
    const machinePeriods = buildMachinePeriods(events)
    const screenList = machinePeriods.filter(p => p.type !== 'allocated').map(p => `${p.type}|${p.start}|${p.end}`).sort()
    const apiList = mine.filter(p => p.kind === 'transit' || p.kind === 'maintenance' || p.kind === 'downtime')
      .map(p => `${p.kind === 'transit' ? 'transit' : 'maintenance'}|${p.start}|${p.actualEnd}`).sort()
    if (machinesKnown.has(machineId) && screenList.join() !== apiList.join()) report.machinePeriodsIdentical = false
    const first = events.reduce((min, e) => (utcDateStr(e.event_date) < min ? utcDateStr(e.event_date) : min), today)
    for (let d = first; d <= today; d = addDay(d)) {
      const sitePainted = siteDayStatus(d, machineId, events, null, null, utcDateStr).status !== 'not-allocated'
      const apiAllocated = allocs.some(p => covers(p, d, today))
      const cal = getDayPeriod(d, machinePeriods, today)
      const ex = `${machineId} ${d}`
      if (sitePainted && !apiAllocated) miss('obra: dia pintado sem período na API', ex, !cal)

      const apiMaint = mine.some(p => (p.kind === 'maintenance' || p.kind === 'downtime') && covers(p, d, today))
      const apiTransit = mine.some(p => p.kind === 'transit' && covers(p, d, today))
      if (cal?.type === 'allocated' && !apiAllocated) miss('máquina: alocado na tela, fora de alocação na API', ex, !sitePainted)
      if (cal?.type === 'transit' && !apiTransit) miss('máquina: trânsito na tela, sem trânsito na API', ex, false)
      if (cal?.type === 'maintenance' && !apiMaint) miss('máquina: manutenção na tela, sem manutenção na API', ex, false)
      if (!cal && apiAllocated) miss('máquina: vazio na tela, alocado na API', ex, sitePainted)
    }
  }
  return report
}
