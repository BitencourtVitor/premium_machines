import { NextRequest } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { fetchAll, loadAllocationEvents, loadMachines, loadRates, loadSites, MACHINE_SELECT } from './data'
import { ApiError, badRequest, dayParam, listParams, notFound, page } from './http'
import { buildPeriods, currentMachineState, groupEventsByMachine, iso, overlaps, Period } from './periods'

// Casos de uso da API pública: carregam, calculam e devolvem no formato documentado em docs/api-publica.md.

const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v))
const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null
const person = (u: any) => (u ? { id: u.id, name: u.nome } : null)

// ---------- sites ----------
export const toSite = (s: any) => ({
  id: s.id,
  title: s.title,
  address: s.address ?? null,
  city: s.city ?? null,
  state: s.state ?? null,
  latitude: num(s.latitude),
  longitude: num(s.longitude),
  geocodingConfidence: num(s.geocoding_confidence),
  isHeadquarters: !!s.is_headquarters,
  active: s.ativo !== false,
  createdAt: iso(s.created_at),
  updatedAt: iso(s.updated_at),
})

export async function listSites(req: NextRequest) {
  return page((await loadSites()).map(toSite), listParams(req))
}

export async function getSite(id: string) {
  const { data: site } = await supabaseServer.from('sites').select('*').eq('id', id).maybeSingle()
  if (!site) throw notFound('Site')
  const periods = (await allPeriods()).filter(p => p.siteId === id && (p.kind === 'allocation' || p.kind === 'scheduled'))
  return { ...toSite(site), allocations: periods }
}

// ---------- machines ----------
const toMachine = (m: any, machineEvents: any[], now: Date) => {
  const type = one(m.machine_type)
  const supplier = one(m.supplier)
  const lastEvent = machineEvents.reduce((max, e) => (e.updated_at > max ? e.updated_at : max), '')
  const { attachedExtensions, ...state } = currentMachineState(m, machineEvents, now)
  return {
    machine: {
      id: m.id,
      unitNumber: m.unit_number,
      machineType: type ? { id: type.id, name: type.nome, icon: type.icon ?? null, isAttachment: !!type.is_attachment } : null,
      ownershipType: m.ownership_type,
      supplier: supplier ? { id: supplier.id, name: supplier.nome } : null,
      billingType: m.billing_type ?? null,
      dailyRate: num(m.daily_rate),
      weeklyRate: num(m.weekly_rate),
      monthlyRate: num(m.monthly_rate),
      active: m.ativo !== false,
      ...state,
      createdAt: iso(m.created_at),
      // muda também quando um evento da máquina muda, porque o estado calculado depende deles
      updatedAt: iso(lastEvent > m.updated_at ? lastEvent : m.updated_at),
    },
    attachedExtensions,
  }
}

export async function listMachines(req: NextRequest) {
  const p = listParams(req)
  const [machines, events] = await Promise.all([loadMachines(), loadAllocationEvents()])
  const byMachine = groupEventsByMachine(events)
  const now = new Date()
  return page(machines.map(m => toMachine(m, byMachine.get(m.id) || [], now).machine), p)
}

export async function getMachine(id: string) {
  const { data: m } = await supabaseServer.from('machines').select(MACHINE_SELECT).eq('id', id).maybeSingle()
  if (!m) throw notFound('Machine')
  const events = await loadAllocationEvents()
  const { machine, attachedExtensions } = toMachine(m, groupEventsByMachine(events).get(id) || [], new Date())
  const periods = (await allPeriods(events)).filter(p => p.machineId === id)
  return { ...machine, attachedExtensions, periods }
}

// ---------- catálogos ----------
export async function listMachineTypes(req: NextRequest) {
  const rows = await fetchAll(() => supabaseServer.from('machine_types').select('*').order('nome').order('id'))
  return page(rows.map(t => ({
    id: t.id, name: t.nome, icon: t.icon ?? null, isAttachment: !!t.is_attachment,
    createdAt: iso(t.created_at), updatedAt: iso(t.updated_at ?? t.created_at),
  })), listParams(req))
}

const toSupplier = (s: any) => ({
  id: s.id, name: s.nome, supplierType: s.supplier_type, active: s.ativo !== false, archived: !!s.archived,
  createdAt: iso(s.created_at), updatedAt: iso(s.updated_at),
})

export async function listSuppliers(req: NextRequest, fuelOnly = false) {
  const rows = await fetchAll(() => {
    const q = supabaseServer.from('suppliers').select('id, nome, supplier_type, ativo, archived, created_at, updated_at')
    return (fuelOnly ? q.eq('supplier_type', 'fuel') : q).order('nome').order('id')
  })
  return page(rows.map(toSupplier), listParams(req))
}

// ---------- alocações ----------
async function allPeriods(events?: any[]): Promise<Period[]> {
  const [machines, sites, evs, rates] = await Promise.all([
    loadMachines(), loadSites(), events ? Promise.resolve(events) : loadAllocationEvents(), loadRates(),
  ])
  return buildPeriods({ machines, sites, events: evs, rates })
}

export async function listAllocations(req: NextRequest) {
  const p = listParams(req)
  const sp = req.nextUrl.searchParams
  const from = dayParam(req, 'from')
  const to = dayParam(req, 'to')
  const machineId = sp.get('machineId')
  const siteId = sp.get('siteId')
  const kind = sp.get('kind')
  const periods = (await allPeriods()).filter(x =>
    overlaps(x, from, to) &&
    (!machineId || x.machineId === machineId) &&
    (!siteId || x.siteId === siteId) &&
    (!kind || x.kind === kind))
  return page(periods, p)
}

// ---------- eventos ----------
const EVENT_SELECT = `*,
  created_by_user:users!allocation_events_created_by_fkey(id, nome),
  approved_by_user:users!allocation_events_approved_by_fkey(id, nome)`

export const toEvent = (e: any) => ({
  id: e.id,
  eventType: e.event_type,
  status: e.status,
  machineId: e.machine_id ?? null,
  siteId: e.site_id ?? null,
  extensionId: e.extension_id ?? null,
  supplierId: e.supplier_id ?? null,
  machineTypeId: e.machine_type_id ?? null,
  eventDate: iso(e.event_date),
  endDate: iso(e.end_date),
  constructionType: e.construction_type ?? null,
  lotBuildingNumber: e.lot_building_number ?? null,
  downtimeReason: e.downtime_reason ?? null,
  downtimeDescription: e.downtime_description ?? null,
  correctsEventId: e.corrects_event_id ?? null,
  correctionDescription: e.correction_description ?? null,
  rejectionReason: e.rejection_reason ?? null,
  notes: e.notas ?? null,
  hasRefueling: e.has_refueling ?? null,
  sharepointLinks: e.sharepoint_links ?? [],
  requestedByName: e.requested_by_name ?? null,
  requestedAt: iso(e.requested_at),
  validatedByName: e.validated_by_name ?? null,
  validatedAt: iso(e.validated_at),
  generatesBackcharge: e.gera_backcharge ?? null,
  backchargeSuppliers: e.backcharge_suppliers ?? [],
  subcontractorReceiptLinks: e.subcontractor_receipt_links ?? [],
  usedBy: e.used_by ?? [],
  allocationSubcontractors: e.allocation_subcontractors ?? [],
  additionalMaintenanceInterventions: e.additional_maintenance_interventions ?? [],
  createdBy: person(one(e.created_by_user)),
  approvedBy: person(one(e.approved_by_user)),
  approvedAt: iso(e.approved_at),
  createdAt: iso(e.created_at),
  updatedAt: iso(e.updated_at),
})

async function queryEvents(req: NextRequest, filters: (q: any) => any) {
  const p = listParams(req)
  // paginação e updatedSince direto no banco: o log de eventos é a maior tabela
  let q = filters(supabaseServer.from('allocation_events').select(EVENT_SELECT, { count: 'exact' }))
  if (p.updatedSince) q = q.gte('updated_at', p.updatedSince)
  const { data, count, error } = await q
    .order('event_date', { ascending: true }).order('created_at', { ascending: true }).order('id', { ascending: true })
    .range(p.offset, p.offset + p.limit - 1)
  if (error) throw new ApiError(500, 'internal_error', 'Internal error')
  return { data: (data || []).map(toEvent), total: count ?? 0, limit: p.limit, offset: p.offset }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidParam = (req: NextRequest, name: string) => {
  const v = req.nextUrl.searchParams.get(name)
  if (v && !UUID.test(v)) throw badRequest(`${name} must be a uuid`)
  return v
}

export function listEvents(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const machineId = uuidParam(req, 'machineId')
  const siteId = uuidParam(req, 'siteId')
  const eventType = sp.get('eventType')
  const status = sp.get('status')
  return queryEvents(req, q => {
    if (machineId) q = q.or(`machine_id.eq.${machineId},extension_id.eq.${machineId}`)
    if (siteId) q = q.eq('site_id', siteId)
    if (eventType) q = q.eq('event_type', eventType)
    if (status) q = q.eq('status', status)
    return q
  })
}

export function listRefuelings(req: NextRequest) {
  const from = dayParam(req, 'from')
  const to = dayParam(req, 'to')
  return queryEvents(req, q => {
    q = q.eq('event_type', 'refueling')
    if (from) q = q.gte('event_date', `${from}T00:00:00.000Z`)
    if (to) q = q.lte('event_date', `${to}T23:59:59.999Z`)
    return q
  })
}

export async function listRefuelingTemplates(req: NextRequest) {
  const rows = await fetchAll(() => supabaseServer.from('refueling_templates').select('*').order('id'))
  return page(rows.map(t => ({
    id: t.id, siteId: t.site_id, machineId: t.machine_id, fuelSupplierId: t.fuel_supplier_id ?? null,
    dayOfWeek: t.day_of_week, timeOfDay: t.time_of_day, active: !!t.is_active, notes: t.notes ?? null,
    createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
  })), listParams(req))
}

// ---------- exclusões ----------
export async function listDeletions(req: NextRequest) {
  const p = listParams(req)
  let q = supabaseServer.from('deleted_records').select('resource, resource_id, deleted_at', { count: 'exact' })
  if (p.updatedSince) q = q.gte('deleted_at', p.updatedSince)
  const { data, count } = await q.order('deleted_at').range(p.offset, p.offset + p.limit - 1)
  return {
    data: (data || []).map(d => ({ resource: d.resource, id: d.resource_id, deletedAt: iso(d.deleted_at) })),
    total: count ?? 0, limit: p.limit, offset: p.offset,
  }
}

