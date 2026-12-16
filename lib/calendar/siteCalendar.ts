// Regra da aba "Calendário de Uso" do SiteDetailsModal. Mora aqui para a tela e a API pública
// usarem exatamente a mesma função. toDateStr converte um instante no dia (AAAA-MM-DD) do fuso
// em uso: na tela, o fuso escolhido pelo usuário; na API, UTC.

export type SiteDayStatus = 'not-allocated' | 'working' | 'working-exceeded' | 'maintenance' | 'in-transit'
type ToDateStr = (date: Date | string) => string

export const utcDateStr: ToDateStr = date => new Date(date).toISOString().split('T')[0]

export function getEntityEvents(allEvents: any[], entityId: string | null) {
  if (!entityId) return []
  return allEvents.filter(e =>
    e.machine_id === entityId ||
    e.machine?.id === entityId ||
    e.extension_id === entityId ||
    e.extension?.id === entityId
  )
}

export function siteDayStatus(
  dateStr: string,
  entityId: string | null,
  allEvents: any[],
  siteId: string | null | undefined,
  expirationDate: string | null,
  toDateStr: ToDateStr
): { status: SiteDayStatus; isOtherSite: boolean } {
  if (!entityId) return { status: 'not-allocated', isOtherSite: false }

  const entityEvents = getEntityEvents(allEvents, entityId)
  const sortedEvents = [...entityEvents].sort((a, b) =>
    new Date(a.event_date).getTime() - new Date(b.event_date).getTime()
  )

  let isAllocated = false
  let isInDowntime = false
  let isInTransit = false
  let currentSiteId = null

  for (const event of sortedEvents) {
    const eventDateStr = toDateStr(event.event_date)
    if (eventDateStr > dateStr) break

    if (event.status !== 'approved' && event.event_type !== 'refueling') continue

    switch (event.event_type) {
      case 'start_allocation':
      case 'extension_attach':
      case 'transport_arrival':
        isAllocated = true
        isInDowntime = false
        currentSiteId = event.site?.id
        if (event.event_type === 'transport_arrival' && eventDateStr === dateStr) {
          isInTransit = true
        } else {
          isInTransit = false
        }
        break

      case 'transport_start':
        isInTransit = true
        break

      case 'end_allocation':
      case 'extension_detach':
        if (eventDateStr < dateStr) {
          isAllocated = false
          isInTransit = false
          isInDowntime = false
          currentSiteId = null
        }
        break

      case 'downtime_start':
      case 'start_downtime':
        isInDowntime = true
        break

      case 'downtime_end':
      case 'end_downtime':
        if (eventDateStr < dateStr) {
          isInDowntime = false
        }
        break
    }
  }

  const isOtherSite = !!(currentSiteId && siteId && String(currentSiteId) !== String(siteId))
  let status: SiteDayStatus = 'not-allocated'

  if (isAllocated) {
    if (expirationDate && dateStr > expirationDate) {
      if (isInTransit) status = 'in-transit'
      else if (isInDowntime) status = 'maintenance'
      else status = 'working-exceeded'
    } else {
      if (isInTransit) status = 'in-transit'
      else if (isInDowntime) status = 'maintenance'
      else status = 'working'
    }
  }

  return { status, isOtherSite }
}

/** Selo de status da alocação na lista do SiteDetailsModal (Ativa, Movida, Encerrada...). */
export function siteAllocationStatusToday(
  allocation: any,
  allEvents: any[],
  isHeadquarters: boolean | undefined,
  todayStatus: SiteDayStatus,
  toDateStr: ToDateStr
): { isActive: boolean; label: string; className: string } {
  const machineId = allocation.machine_id
  const dayStatus = todayStatus

  // Busca se existe manutenção ativa para esta máquina em QUALQUER lugar
  const allMachineEvents = getEntityEvents(allEvents, machineId)
  const hasActiveDowntime = allMachineEvents.some(e =>
    (e.event_type === 'downtime_start' || e.event_type === 'start_downtime') &&
    e.status === 'approved' &&
    !allMachineEvents.some(end =>
      (end.event_type === 'downtime_end' || end.event_type === 'end_downtime') &&
      new Date(end.event_date) > new Date(e.event_date)
    )
  )

  const isMaintenance = dayStatus === 'maintenance' || hasActiveDowntime
  const isExceeded = dayStatus === 'working-exceeded'
  const isInTransit = dayStatus === 'in-transit' || allocation.status === 'in_transit'

  // Uma alocação é considerada ativa se o seu status no ciclo for 'allocated'
  const isStillAllocated = allocation.status === 'allocated' || allocation.status === 'active' || allocation.status === 'exceeded'

  // Verificamos se houve fim de alocação após o início desta alocação nos eventos aprovados
  const allocationStartDate = new Date(allocation.start_date || allocation.allocation_start)
  const hasEndEvent = allMachineEvents.some(e =>
    e.event_type === 'end_allocation' &&
    e.status === 'approved' &&
    new Date(e.event_date) >= allocationStartDate
  )

  // Se houve evento de fim, ela está encerrada, independente do status no objeto allocation
  const isActuallyEnded = !isStillAllocated || hasEndEvent

  if (isMaintenance) {
    return {
      isActive: true,
      label: 'Manutenção',
      className: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400'
    }
  }

  if (isInTransit) {
    // Prioridade absoluta para a presença física:
    // Se is_currently_at_site for true, ela está CHEGANDO nesta obra (Em trânsito)
    // Se is_currently_at_site for false, ela SAIU desta obra (Movida)
    const isCurrentlyHere = allocation.is_currently_at_site === true

    // Se houve um evento de fim de alocação, ignoramos o status de trânsito para mostrar Encerrada
    if (!hasEndEvent) {
      return {
        isActive: true,
        label: isCurrentlyHere ? 'Em trânsito' : 'Movida',
        className: isCurrentlyHere
          ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
          : 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400 font-bold border border-pink-200'
      }
    }
  }

  if (isExceeded && !isActuallyEnded) {
    return {
      isActive: true,
      label: 'Ativa Excedida',
      className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-semibold border border-red-200'
    }
  }

  // Se não estiver fisicamente aqui e não for sede, e NÃO houver evento de fim, é 'Movida'
  if (!isActuallyEnded && allocation.is_currently_at_site === false && !isHeadquarters) {
    return {
      isActive: true,
      label: 'Movida',
      className: 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400 font-bold border border-pink-200'
    }
  }

  const today = toDateStr(new Date())
  const dateToUse = allocation.start_date || allocation.allocation_start
  const startDate = dateToUse ? toDateStr(dateToUse) : null

  if (!isActuallyEnded) {
    // Usar planned_end_date para verificação de excedido, ou end_date como fallback
    const expirationDateStr = allocation.planned_end_date
      ? toDateStr(allocation.planned_end_date)
      : (allocation.end_date ? toDateStr(allocation.end_date) : null)

    if (expirationDateStr && today > expirationDateStr) {
      return {
        isActive: true,
        label: 'Ativa Excedida',
        className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-semibold border border-red-200'
      }
    }

    return {
      isActive: true,
      label: 'Ativa',
      className: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
    }
  }

  if (startDate && startDate >= today) {
    return {
      isActive: false,
      label: 'Agendada',
      className: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
    }
  }

  return {
    isActive: false,
    label: 'Encerrada',
    className: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 font-medium'
  }
}
