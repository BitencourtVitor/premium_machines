/** @jest-environment node */
import { compareWithCalendars } from '../calendarCompare'
import { buildPeriods } from '../periods'

// 3.4: GET /allocations precisa bater, dia a dia, com os calendários das telas.
// Caso fixo sempre; com COMPARE_PROD=1, roda também sobre os dados reais (somente leitura).

const now = new Date('2026-03-20T15:00:00Z')
const machine = { id: 'm1', unit_number: 'R-1', ownership_type: 'rented', ativo: true, supplier_id: 's1', machine_type_id: 't1', daily_rate: 100, weekly_rate: 500, monthly_rate: 1500, supplier: { id: 's1', nome: 'Rent Co' }, machine_type: { id: 't1', nome: 'Lift' } }
const sites = [{ id: 'A', title: 'Obra A' }, { id: 'B', title: 'Obra B' }]
let seq = 0
const ev = (event_type: string, date: string, extra: any = {}) => ({
  id: `e${++seq}`, event_type, machine_id: 'm1', status: 'approved', event_date: `${date}T12:00:00+00:00`,
  created_at: `${date}T12:00:0${seq % 10}+00:00`, updated_at: `${date}T12:00:00+00:00`, site_id: null, ...extra,
  site: extra.site_id ? { id: extra.site_id, title: extra.site_id } : null,
})
const events = [
  ev('start_allocation', '2026-01-05', { site_id: 'A', end_date: '2026-02-01T00:00:00+00:00' }),
  ev('downtime_start', '2026-01-10', { site_id: 'A', downtime_reason: 'corrective' }),
  ev('downtime_end', '2026-01-13', { site_id: 'A' }),
  ev('end_allocation', '2026-01-31', { site_id: 'A' }),
  ev('start_allocation', '2026-02-10', { site_id: 'B', end_date: '2026-03-01T00:00:00+00:00' }),
]

test('caso fixo: períodos e cores batem com os dois calendários', () => {
  const report = compareWithCalendars({ machines: [machine], sites, events, rates: [], now })
  expect(report.apiOnly).toEqual({})
  expect(report.screensDisagree).toEqual({})
  expect(report.overlapColor).toEqual({})
  expect(report.machinePeriodsIdentical).toBe(true)
  expect(report.daysChecked).toBeGreaterThan(50)

  const periods = buildPeriods({ machines: [machine], sites, events, rates: [], now })
  const a = periods.find(p => p.kind === 'allocation' && p.siteId === 'A')!
  expect(a).toMatchObject({ start: '2026-01-05', plannedEnd: '2026-02-01', actualEnd: '2026-01-31', status: 'finished' })
  expect(a.days).toEqual({ used: 26, planned: 27, exceeded: 0 })
  expect(a.cost).toMatchObject({ rateSource: 'machine', validDays: 23, invalidDays: 3 })
  const b = periods.find(p => p.kind === 'allocation' && p.siteId === 'B')!
  expect(b).toMatchObject({ status: 'exceeded', actualEnd: null })
  expect(b.days!.exceeded).toBe(19)
  expect(periods.find(p => p.kind === 'maintenance')).toMatchObject({ start: '2026-01-10', actualEnd: '2026-01-13', downtimeReason: 'corrective' })
  // id estável: mesma entrada, mesmo id
  expect(buildPeriods({ machines: [machine], sites, events, rates: [], now }).map(p => p.id)).toEqual(periods.map(p => p.id))
})

const prod = process.env.COMPARE_PROD === '1' ? test : test.skip
prod('dados reais: API x calendários', async () => {
  const data = await import('../data')
  const [machines, sitesReal, eventsReal, rates] = await Promise.all([
    data.loadMachines(), data.loadSites(), data.loadAllocationEvents(), data.loadRates(),
  ])
  const report = compareWithCalendars({ machines, sites: sitesReal, events: eventsReal, rates })
  console.log(JSON.stringify({ machines: machines.length, events: eventsReal.length, ...report }, null, 2))
  // dado sujo de produção (ex.: end_allocation duplicado) gera divergência que vem da própria lista
  // do modal da obra; o relatório acima mostra cada caso. O que precisa ser sempre igual:
  expect(report.machinePeriodsIdentical).toBe(true)
}, 120000)
