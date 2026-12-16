import { supabaseServer } from '@/lib/supabase-server'

// Leitura do banco para a API pública. O PostgREST corta cada resposta em 1000 linhas, então
// toda leitura de tabela inteira pagina por range.

const PAGE = 1000

export async function fetchAll<T = any>(build: () => any): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...(data || []))
    if (!data || data.length < PAGE) return rows
  }
}

export const MACHINE_SELECT = `
  id, unit_number, ownership_type, billing_type, daily_rate, weekly_rate, monthly_rate, ativo,
  machine_type_id, supplier_id, created_at, updated_at,
  machine_type:machine_types(id, nome, icon, is_attachment),
  supplier:suppliers(id, nome)
`

export const loadMachines = () =>
  fetchAll(() => supabaseServer.from('machines').select(MACHINE_SELECT).order('unit_number').order('id'))

export const loadSites = () =>
  fetchAll(() => supabaseServer.from('sites').select('*').order('title').order('id'))

/** Eventos usados pelo motor de alocação: sem rejeitados, sem abastecimento, em ordem cronológica. */
export const loadAllocationEvents = () =>
  fetchAll(() => supabaseServer
    .from('allocation_events')
    .select(`*, site:sites(id, title), extension:machines!extension_id(id, unit_number, machine_type:machine_types(id, nome, icon, is_attachment))`)
    .neq('status', 'rejected')
    .neq('event_type', 'refueling')
    .order('event_date', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }))

export const loadRates = () =>
  fetchAll(() => supabaseServer.from('supplier_machine_type_rates').select('*').order('id'))
