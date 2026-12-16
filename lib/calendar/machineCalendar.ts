// Regra do calendário de uso por máquina (MachineHistoryCalendar). Mora aqui para a tela e a API
// pública usarem exatamente a mesma função.

export type CalendarPeriod = {
  start: string
  end: string | null
  type: 'allocated' | 'maintenance' | 'transit'
  site?: string
  siteId?: string | null
  openingEventId?: string
  reason?: string | null
}

export function buildMachinePeriods(events: any[]): CalendarPeriod[] {
  const sorted = [...events]
    .filter(e => e.status === 'approved' || e.event_type === 'refueling')
    .sort((a, b) => new Date(a.event_date).getTime() - new Date(b.event_date).getTime())

  const periods: CalendarPeriod[] = []
  let alloc: any = null
  let mainten: any = null
  let transit: any = null
  const allocPeriod = (end: string): CalendarPeriod => ({
    start: alloc.event_date.split('T')[0], end, type: 'allocated', site: alloc.site?.title || undefined,
    siteId: alloc.site_id ?? null, openingEventId: alloc.id,
  })

  for (const e of sorted) {
    const d = e.event_date.split('T')[0]
    switch (e.event_type) {
      case 'start_allocation':
        alloc = e; break
      case 'end_allocation':
        if (alloc) { periods.push(allocPeriod(d)); alloc = null } break
      case 'downtime_start':
        mainten = e; break
      case 'downtime_end':
        if (mainten) {
          periods.push({ start: mainten.event_date.split('T')[0], end: d, type: 'maintenance', siteId: mainten.site_id ?? null, openingEventId: mainten.id, reason: mainten.downtime_reason ?? null })
          mainten = null
        } break
      case 'transport_start':
        if (alloc) { periods.push(allocPeriod(d)); alloc = null }
        transit = e; break
      case 'transport_arrival':
        if (transit) {
          periods.push({ start: transit.event_date.split('T')[0], end: d, type: 'transit', siteId: e.site_id ?? transit.site_id ?? null, openingEventId: transit.id })
          transit = null
        }
        alloc = e; break
    }
  }
  if (alloc) periods.push({ ...allocPeriod(''), end: null })
  if (mainten) periods.push({ start: mainten.event_date.split('T')[0], end: null, type: 'maintenance', siteId: mainten.site_id ?? null, openingEventId: mainten.id, reason: mainten.downtime_reason ?? null })
  if (transit) periods.push({ start: transit.event_date.split('T')[0], end: null, type: 'transit', siteId: transit.site_id ?? null, openingEventId: transit.id })
  return periods
}

export function getDayPeriod(dateStr: string, periods: CalendarPeriod[], todayStr = new Date().toISOString().split('T')[0]): CalendarPeriod | null {
  for (const p of periods) {
    const end = p.end ?? todayStr
    if (dateStr >= p.start && dateStr <= end) return p
  }
  return null
}
