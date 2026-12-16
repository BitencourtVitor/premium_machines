import { createHash } from 'crypto'
import { buildHistoricalSiteAllocations } from '@/lib/allocation/queries'
import { calculateStateFromEvents } from '@/lib/allocation/stateCalculation'
import {
  allocationCostsFrom, allocationDayBreakdownFrom, buildMaintenancePeriods, diffDays, pickSupplierMachineTypeRate,
} from '@/lib/allocation/financial'
import { buildMachinePeriods } from '@/lib/calendar/machineCalendar'
import { siteAllocationStatusToday, siteDayStatus, utcDateStr } from '@/lib/calendar/siteCalendar'

// Períodos de uso (GET /allocations), calculados pelas mesmas funções das telas:
// - allocation/scheduled: buildHistoricalSiteAllocations (lista da obra no SiteDetailsModal), com o
//   selo de status de siteAllocationStatusToday e o custo de calculateAllocationDayBreakdown;
// - maintenance/downtime/transit: buildMachinePeriods (MachineHistoryCalendar).
// Tudo puro: recebe os dados já carregados. Dias em UTC (fuso padrão das telas).

export type PeriodKind = 'allocation' | 'scheduled' | 'maintenance' | 'downtime' | 'transit'
export type PeriodStatus = 'active' | 'exceeded' | 'maintenance' | 'in_transit' | 'moved' | 'scheduled' | 'finished'

export type Period = {
  id: string
  kind: PeriodKind
  status: PeriodStatus
  machineId: string
  siteId: string | null
  openingEventId: string
  start: string
  plannedEnd: string | null
  actualEnd: string | null
  constructionType: string | null
  lotBuildingNumber: string | null
  supplierId: string | null
  downtimeReason: string | null
  days: { used: number; planned: number | null; exceeded: number } | null
  cost: {
    total: number | null
    gross: number | null
    credit: number | null
    rateSource: 'category' | 'machine' | 'none'
    validDays: number
    invalidDays: number
    blocks: { fourWeeks: number; weeks: number; days: number } | null
  } | null
  updatedAt: string
}

const STATUS_BY_LABEL: Record<string, PeriodStatus> = {
  'Ativa': 'active',
  'Ativa Excedida': 'exceeded',
  'Manutenção': 'maintenance',
  'Em trânsito': 'in_transit',
  'Movida': 'moved',
  'Agendada': 'scheduled',
  'Encerrada': 'finished',
}

const MAINTENANCE_REASONS = ['maintenance', 'preventive', 'corrective', 'defect']

/** UUID estável (formato v5) derivado de uma chave: o mesmo período sempre tem o mesmo id. */
export function stableUuid(key: string): string {
  const h = createHash('sha1').update(key).digest('hex')
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null)
const day = (v: string | null | undefined) => (v ? utcDateStr(v) : null)

export function groupEventsByMachine(events: any[]): Map<string, any[]> {
  const byMachine = new Map<string, any[]>()
  const push = (id: string, e: any) => {
    if (!byMachine.has(id)) byMachine.set(id, [])
    byMachine.get(id)!.push(e)
  }
  for (const e of events) {
    if (e.machine_id) push(e.machine_id, e)
    if (e.extension_id && e.extension_id !== e.machine_id) push(e.extension_id, e)
  }
  return byMachine
}

/**
 * events: eventos não rejeitados e sem abastecimento, em ordem cronológica crescente (event_date,
 * created_at), como o motor de alocação recebe.
 */
export function buildPeriods(input: { machines: any[]; sites: any[]; events: any[]; rates: any[]; now?: Date }): Period[] {
  const now = input.now ?? new Date()
  const nowIso = now.toISOString()
  const today = utcDateStr(now)
  const machinesById = new Map(input.machines.map(m => [m.id, m]))
  const sitesById = new Map(input.sites.map(s => [s.id, s]))
  const byMachine = groupEventsByMachine(input.events)
  // As telas recebem os eventos do mais novo para o mais antigo e reordenam com sort estável:
  // a mesma entrada garante o mesmo desempate entre eventos do mesmo instante.
  const screenOrder = [...input.events].reverse()
  const screenByMachine = groupEventsByMachine(screenOrder)
  const lastChange = new Map<string, string>()
  for (const [id, evs] of Array.from(byMachine.entries())) {
    lastChange.set(id, evs.reduce((max, e) => (e.updated_at > max ? e.updated_at : max), ''))
  }

  const periods: Period[] = []

  // 1. Alocações por obra
  const siteIds = Array.from(new Set(input.events.map(e => e.site_id).filter(Boolean))) as string[]
  for (const siteId of siteIds) {
    const site = sitesById.get(siteId)
    for (const a of buildHistoricalSiteAllocations(siteId, input.events, input.machines)) {
      const machine = machinesById.get(a.machine_id)
      const machineEvents = screenByMachine.get(a.machine_id) || []
      const expiration = day(a.planned_end_date || a.end_date)
      const todayStatus = siteDayStatus(today, a.machine_id, machineEvents, siteId, expiration, utcDateStr).status
      const label = siteAllocationStatusToday(a, machineEvents, site?.is_headquarters, todayStatus, utcDateStr).label
      const opening = input.events.find(e => e.id === a.allocation_event_id)
      const start = day(a.allocation_start)!
      // o motor zera planned_end_date quando o ciclo encerra; o planejado continua no evento que abriu
      const plannedEnd = day(a.planned_end_date) ?? day(opening?.end_date)
      const actualEnd = day(a.actual_end_date)
      const usedUntil = actualEnd ?? today

      let cost: Period['cost'] = null
      if (a.machine_ownership === 'rented' && a.allocation_start) {
        const windowEnd = a.actual_end_date || nowIso
        const downtime = (byMachine.get(a.machine_id) || []).filter(e =>
          e.machine_id === a.machine_id && e.status === 'approved' &&
          (e.event_type === 'downtime_start' || e.event_type === 'downtime_end') &&
          new Date(e.event_date) <= new Date(windowEnd))
        const maint = buildMaintenancePeriods(downtime)
        const rate = machine?.supplier_id && machine?.machine_type_id
          ? pickSupplierMachineTypeRate(input.rates, machine.supplier_id, machine.machine_type_id, windowEnd)
          : null
        const costs = allocationCostsFrom(machine, rate, a.allocation_start, windowEnd, maint)
        const b = allocationDayBreakdownFrom(maint, a.allocation_start, windowEnd, costs)
        cost = {
          total: b.valid_cost,
          gross: b.gross_cost,
          credit: b.credit_amount,
          rateSource: b.rate_source,
          validDays: b.valid_days,
          invalidDays: b.invalid_days,
          blocks: b.blocks ? { fourWeeks: b.blocks.fourWeekBlocks, weeks: b.blocks.weeks, days: b.blocks.days } : null,
        }
      }

      periods.push({
        id: stableUuid(`allocation:${a.allocation_event_id}:${siteId}`),
        kind: start > today ? 'scheduled' : 'allocation',
        status: STATUS_BY_LABEL[label] ?? 'finished',
        machineId: a.machine_id,
        siteId,
        openingEventId: a.allocation_event_id!,
        start,
        plannedEnd,
        actualEnd,
        constructionType: a.construction_type ?? null,
        lotBuildingNumber: a.lot_building_number ?? null,
        supplierId: opening?.supplier_id ?? machine?.supplier?.id ?? null,
        downtimeReason: null,
        days: {
          used: Math.max(0, diffDays(usedUntil, start)),
          planned: plannedEnd ? diffDays(plannedEnd, start) : null,
          exceeded: plannedEnd ? Math.max(0, diffDays(usedUntil, plannedEnd)) : 0,
        },
        cost,
        updatedAt: iso(lastChange.get(a.machine_id) || nowIso)!,
      })
    }
  }

  // 2. Manutenção, parada e trânsito (calendário da máquina)
  for (const [machineId, evs] of Array.from(screenByMachine.entries())) {
    if (!machinesById.has(machineId)) continue
    for (const p of buildMachinePeriods(evs)) {
      if (p.type === 'allocated') continue
      const kind: PeriodKind = p.type === 'transit' ? 'transit' : MAINTENANCE_REASONS.includes(p.reason || '') ? 'maintenance' : 'downtime'
      const opening = evs.find(e => e.id === p.openingEventId)
      periods.push({
        id: stableUuid(`${kind}:${p.openingEventId}`),
        kind,
        status: p.end ? 'finished' : 'active',
        machineId,
        siteId: p.siteId ?? null,
        openingEventId: p.openingEventId!,
        start: p.start,
        plannedEnd: day(opening?.end_date),
        actualEnd: p.end,
        constructionType: opening?.construction_type ?? null,
        lotBuildingNumber: opening?.lot_building_number ?? null,
        supplierId: opening?.supplier_id ?? null,
        downtimeReason: p.type === 'maintenance' ? p.reason ?? null : null,
        days: null,
        cost: null,
        updatedAt: iso(lastChange.get(machineId) || nowIso)!,
      })
    }
  }

  return periods.sort((a, b) => (a.start === b.start ? a.id.localeCompare(b.id) : a.start < b.start ? -1 : 1))
}

/** Estado atual da máquina pelo motor de eventos (não pelo cache machines.status). */
export function currentMachineState(machine: any, machineEvents: any[], now = new Date()) {
  if (!machine.ativo) return { currentStatus: 'inactive', currentSiteId: null, currentSince: null, attachedExtensions: [] }
  const s = calculateStateFromEvents(machine.id, machineEvents, now)
  let since: string | null = null
  if (s.status === 'maintenance') since = s.downtime_start
  else if (s.status === 'in_transit') since = machineEvents.find(e => e.id === s.current_allocation_event_id)?.event_date ?? null
  else if (s.status === 'allocated' || s.status === 'exceeded') {
    since = machineEvents.find(e => e.id === s.current_allocation_event_id)?.event_date ?? s.allocation_start
  } else {
    const today = utcDateStr(now)
    const lastEnd = [...machineEvents].reverse().find(e =>
      ['end_allocation', 'extension_detach'].includes(e.event_type) && utcDateStr(e.event_date) <= today)
    since = lastEnd?.event_date ?? null
  }
  return {
    currentStatus: s.status,
    currentSiteId: s.status === 'available' ? null : s.current_site_id,
    currentSince: iso(since),
    attachedExtensions: s.attached_extensions.map(x => ({
      machineId: x.extension_id, unitNumber: x.extension_unit_number, attachedAt: iso(x.attached_at),
    })),
  }
}

/** Filtro de /allocations: período que cruza [from, to] vem inteiro. */
export function overlaps(p: Period, from: string | null, to: string | null, today = utcDateStr(new Date())) {
  const end = p.actualEnd ?? (p.start > today ? p.start : today)
  return (!from || end >= from) && (!to || p.start <= to)
}
