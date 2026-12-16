# API pública do Premium Machines (v1)

API somente leitura para outros sistemas da Premium (o BOR é o primeiro consumidor). Segue o mesmo
padrão da API pública do BuilderLog: base `/api/public/v1`, Bearer token, JSON em camelCase e
webhook assinado com HMAC-SHA256.

Este documento é parte da API: toda mudança de endpoint, campo, valor de status ou evento de webhook
atualiza este arquivo no mesmo commit.

Sumário: [Acesso](#1-acesso) · [Convenções](#2-convenções) · [Endpoints](#3-endpoints) ·
[Valores e cores](#4-valores-de-status-kind-e-eventtype) · [Relatórios](#5-relatórios) ·
[Webhook](#6-webhook)

---

## 1. Acesso

### Obter um token

1. Entre no Machines com um usuário **admin** (ou dev).
2. Abra **Configurações > Acesso à API** e confirme o seu PIN. A tela fica liberada por 30 minutos.
3. Em **Tokens**, dê um nome (ex.: `BOR produção`) e clique em **Gerar token**.
4. Copie o token na hora: ele aparece **uma vez só**. O banco guarda apenas o hash sha256 e os
   primeiros caracteres (`pm_xxxxxxx…`) para você reconhecer o token na lista.

### Usar

```http
GET /api/public/v1/machines HTTP/1.1
Host: <URL do Machines>
Authorization: Bearer pm_...
```

### Revogar

Na mesma tela, **Revogar** ao lado do token. O efeito é imediato: a próxima requisição com ele
recebe `401`. Token revogado não volta; gere outro.

### Limites e regras

- Só `GET`. Qualquer outro método recebe `405`.
- 120 requisições por minuto por token (janela móvel de 60 s). Passou disso: `429` com o cabeçalho
  `Retry-After` (segundos até liberar).
- Toda requisição, inclusive as recusadas, fica no **Log de requisições** da tela: token, método,
  caminho, query, status e duração.
- A API não devolve dado de usuário além de `id` e `name` de quem criou ou aprovou algo, e nunca
  devolve chave de Mapbox, Geoapify ou Supabase.

---

## 2. Convenções

| Item | Regra |
|---|---|
| Base | `/api/public/v1` |
| Formato | JSON, chaves em camelCase, valores de status em inglês |
| Dia | `AAAA-MM-DD`, sempre em UTC (o fuso padrão das telas) |
| Instante | ISO 8601 UTC, ex.: `2026-11-17T18:30:47.484Z` |
| Identificador | todo recurso tem `id` (uuid), `createdAt` e `updatedAt` (os períodos de 3.4 têm `updatedAt`) |

### Listas

Toda lista aceita:

| Parâmetro | Padrão | Regra |
|---|---|---|
| `limit` | 100 | inteiro de 1 a 500 |
| `offset` | 0 | inteiro >= 0 |
| `updatedSince` | (nenhum) | instante ISO; devolve o que foi criado, alterado ou desativado a partir dele (`updatedAt >= updatedSince`) |

E responde sempre:

```json
{ "data": [ ... ], "total": 108, "limit": 100, "offset": 0 }
```

`total` é o total depois dos filtros, antes da paginação.

### Sincronização incremental

1. Carga inicial: pagine cada lista sem `updatedSince`.
2. Guarde o instante em que a carga começou.
3. Nas seguintes, peça `?updatedSince=<instante guardado>` e depois `GET /deletions?updatedSince=...`
   para apagar o que sumiu. O limite é inclusivo, então um registro pode vir de novo: trate como upsert.
4. O webhook (seção 6) avisa quando vale a pena sincronizar; ele não carrega o dado.

Registro desativado continua vindo, com `active: false` (obras, máquinas, fornecedores) ou
`archived: true` (fornecedores). Registro apagado de verdade só aparece em `/deletions`.

Atenção: o estado calculado de uma máquina e o status de um período mudam com a passagem do tempo
(uma alocação vira `exceeded` no dia seguinte ao vencimento) sem nenhuma gravação. `updatedSince`
pega toda mudança de dado; para status dependentes do dia, releia `/machines` e `/allocations` ao
menos uma vez por dia.

### Erros

```json
{ "error": { "code": "bad_request", "message": "limit must be an integer from 1 to 500" } }
```

| HTTP | code | Quando |
|---|---|---|
| 400 | `bad_request` | parâmetro inválido |
| 401 | `unauthorized` | sem token, token inválido ou revogado |
| 404 | `not_found` | id ou endpoint inexistente |
| 429 | `rate_limited` | mais de 120 requisições no último minuto (veja `Retry-After`) |
| 500 | `internal_error` | erro do servidor |

---

## 3. Endpoints

| Método e caminho | O que devolve |
|---|---|
| `GET /sites` | obras |
| `GET /sites/{id}` | uma obra com as alocações dela |
| `GET /machines` | máquinas com o estado atual calculado |
| `GET /machines/{id}` | uma máquina com extensões anexadas e períodos |
| `GET /machine-types` | categorias de máquina |
| `GET /suppliers` | fornecedores |
| `GET /fuel-suppliers` | fornecedores de combustível |
| `GET /allocations` | períodos de uso (alocação, manutenção, parada, trânsito) já calculados |
| `GET /events` | log bruto de `allocation_events` |
| `GET /refuelings` | abastecimentos |
| `GET /refueling-templates` | abastecimentos programados |
| `GET /dashboard` | indicadores do dashboard |
| `GET /reports/{name}` | os 7 relatórios, em linhas JSON |
| `GET /deletions` | registros apagados |

### 3.1 `GET /sites` e `GET /sites/{id}`

```json
{
  "id": "3f1c2a90-1b2c-4d5e-8f90-0a1b2c3d4e5f",
  "title": "Lakeview Residences",
  "address": "1200 Lake Rd, Orlando, FL 32801",
  "city": "Orlando",
  "state": "FL",
  "latitude": 28.5384,
  "longitude": -81.3789,
  "geocodingConfidence": 0.98,
  "isHeadquarters": false,
  "active": true,
  "createdAt": "2026-02-03T14:10:00.000Z",
  "updatedAt": "2026-10-01T09:00:00.000Z"
}
```

| Campo | Significado |
|---|---|
| `title` | nome da obra |
| `address`, `city`, `state` | endereço como cadastrado |
| `latitude`, `longitude` | coordenadas usadas no mapa (podem ser `null` se a obra não foi geocodificada) |
| `geocodingConfidence` | confiança do geocoding, de 0 a 1 |
| `isHeadquarters` | `true` na sede (pátio da empresa) |
| `active` | `false` quando a obra foi arquivada |

`GET /sites/{id}` acrescenta `allocations`: os períodos de `GET /allocations` com `kind` `allocation`
ou `scheduled` dessa obra (a mesma lista do modal da obra no mapa).

### 3.2 `GET /machines` e `GET /machines/{id}`

```json
{
  "id": "89ca9739-0000-4000-8000-000000000001",
  "unitNumber": "F100401",
  "machineType": { "id": "511ccf0e-0000-4000-8000-000000000002", "name": "Forklift - 10K", "icon": "forklift", "isAttachment": false },
  "ownershipType": "rented",
  "supplier": { "id": "6f8e77d6-0000-4000-8000-000000000003", "name": "Acme Equipment Rental" },
  "billingType": "daily",
  "dailyRate": 170,
  "weeklyRate": 600,
  "monthlyRate": 1500,
  "active": true,
  "currentStatus": "exceeded",
  "currentSiteId": "3f1c2a90-1b2c-4d5e-8f90-0a1b2c3d4e5f",
  "currentSince": "2026-11-13T00:00:00.000Z",
  "createdAt": "2026-11-17T18:30:47.484Z",
  "updatedAt": "2026-11-17T18:33:06.671Z"
}
```

| Campo | Significado |
|---|---|
| `unitNumber` | número da unidade (placa interna) |
| `machineType` | categoria; `icon` é o nome do arquivo de ícone; `isAttachment` marca extensões (implementos) |
| `ownershipType` | `owned` (própria) ou `rented` (alugada) |
| `supplier` | locadora, ou `null` |
| `billingType` | `daily`, `weekly` ou `monthly` |
| `dailyRate`, `weeklyRate`, `monthlyRate` | taxas manuais da máquina; o custo usa primeiro a tabela de preço do fornecedor por categoria e só cai nestas se não houver |
| `active` | `false` quando a máquina foi desativada |
| `currentStatus` | estado de hoje calculado pelos eventos (veja [4.1](#41-currentstatus-da-máquina)), não o cache `machines.status` |
| `currentSiteId` | obra onde a máquina está; em trânsito, a obra de origem; `null` se disponível |
| `currentSince` | instante do evento que levou ao estado atual |
| `updatedAt` | o maior entre a última alteração da máquina e a do último evento dela |

`GET /machines/{id}` acrescenta:

- `attachedExtensions`: `[{ "machineId": "...", "unitNumber": "EXT-01", "attachedAt": "..." }]`
- `periods`: todos os períodos de `GET /allocations` dessa máquina.

### 3.3 Catálogos

`GET /machine-types`

```json
{ "id": "511ccf0e-0000-4000-8000-000000000002", "name": "Forklift - 10K", "icon": "forklift", "isAttachment": false,
  "createdAt": "2026-01-10T12:00:00.000Z", "updatedAt": "2026-01-10T12:00:00.000Z" }
```

`GET /suppliers` (todos) e `GET /fuel-suppliers` (só `supplierType: "fuel"`)

```json
{ "id": "6f8e77d6-0000-4000-8000-000000000003", "name": "Acme Equipment Rental", "supplierType": "both",
  "active": true, "archived": false, "createdAt": "2026-01-10T12:37:56.087Z", "updatedAt": "2026-01-10T12:41:21.493Z" }
```

`supplierType`: `rental` (locação), `maintenance` (manutenção), `both` (locação e manutenção),
`fuel` (combustível).

### 3.4 `GET /allocations`

O endpoint principal. Devolve os períodos de uso **já calculados pelas mesmas funções das telas**.
O BOR não deve recalcular nada a partir dos eventos.

Parâmetros (além dos de lista):

| Parâmetro | Regra |
|---|---|
| `from`, `to` | `AAAA-MM-DD`; devolve períodos que cruzam o intervalo, **inteiros** (não recorta) |
| `machineId` | só períodos dessa máquina |
| `siteId` | só períodos dessa obra |
| `kind` | só um tipo de período |

```json
{
  "id": "084ad92f-ad10-54eb-a3bc-992ecf9d9ab4",
  "kind": "allocation",
  "status": "finished",
  "machineId": "69be2a46-0000-4000-8000-000000000004",
  "siteId": "f5cb7a4b-0000-4000-8000-000000000005",
  "openingEventId": "c756d0e7-0000-4000-8000-000000000006",
  "start": "2024-07-24",
  "plannedEnd": "2026-04-29",
  "actualEnd": "2026-04-24",
  "constructionType": "building",
  "lotBuildingNumber": "B-12",
  "supplierId": "6f8e77d6-0000-4000-8000-000000000003",
  "downtimeReason": null,
  "days": { "used": 639, "planned": 644, "exceeded": 0 },
  "cost": {
    "total": 9900,
    "gross": 9900,
    "credit": 0,
    "rateSource": "category",
    "validDays": 639,
    "invalidDays": 0,
    "blocks": { "fourWeeks": 4, "weeks": 0, "days": 0 }
  },
  "updatedAt": "2026-07-06T19:05:10.356Z"
}
```

| Campo | Significado |
|---|---|
| `id` | id estável do período, derivado do evento que o abriu (e da obra, em alocações). O mesmo período sempre tem o mesmo id |
| `kind` | tipo do período ([4.2](#42-kind-do-período)) |
| `status` | situação hoje ([4.3](#43-status-do-período)) |
| `machineId`, `siteId` | máquina e obra. Em trânsito, `siteId` é o destino; em manutenção, a obra registrada no evento (pode ser `null`) |
| `openingEventId` | id do evento (`GET /events`) que abriu o período |
| `start` | primeiro dia do período |
| `plannedEnd` | vencimento planejado (o `endDate` do evento que abriu), ou `null` |
| `actualEnd` | último dia do período; `null` enquanto está aberto |
| `constructionType` | `house`, `lot` ou `building`, quando informado |
| `lotBuildingNumber` | número do lote ou prédio |
| `supplierId` | fornecedor do evento que abriu; em alocação, cai para a locadora da máquina |
| `downtimeReason` | motivo da parada ([4.5](#45-downtimereason)), só em `maintenance` e `downtime` |
| `days` | só em alocação: `used` (dias de `start` até `actualEnd`, ou até hoje se aberto), `planned` (de `start` até `plannedEnd`), `exceeded` (dias além de `plannedEnd`) |
| `cost` | só em alocação de máquina **alugada** (senão `null`); vem de `calculateAllocationDayBreakdown`, o mesmo cálculo das telas e relatórios |
| `cost.total` | custo cobrável (dias válidos), na moeda cadastrada; `null` se não há taxa |
| `cost.gross` | custo se todos os dias fossem cobrados |
| `cost.credit` | `gross - total`: crédito por dias de manutenção |
| `cost.rateSource` | `category` (tabela de preço do fornecedor por categoria), `machine` (taxas da máquina) ou `none` |
| `cost.validDays`, `cost.invalidDays` | dias cobrados e dias de crédito (manutenção) |
| `cost.blocks` | combinação mais barata de blocos usada em `total`: `fourWeeks` (blocos de 4 semanas, a "taxa mensal"), `weeks` e `days` |
| `updatedAt` | última alteração em qualquer evento da máquina |

Regras de cálculo, para quem precisar explicar um número:

- Períodos de alocação são os ciclos da lista do modal da obra (`buildHistoricalSiteAllocations`): um
  ciclo vai de `start_allocation` (ou `extension_attach` com obra) até `end_allocation` ou
  `extension_detach`. Transporte não encerra o ciclo: uma máquina que vai da obra A para a B gera um
  período em A e outro em B, ambos com o mesmo `openingEventId`.
- Manutenção, parada e trânsito vêm do calendário da máquina (`buildMachinePeriods`), só com eventos
  aprovados.
- Custo: blocos de 4 semanas, semana e dia, escolhendo a combinação mais barata; a tabela de preço
  vigente é a da data final do período; dias anteriores à vigência da tabela não são cobrados;
  dias de manutenção (preventiva ou corretiva) viram crédito. Período aberto é estimado até agora.
- Quando períodos se sobrepõem no mesmo dia, a leitura recomendada é: `transit` > `maintenance`/`downtime`
  > `allocation`. As telas nem sempre pintam assim (veja a nota de conferência abaixo).

Conferência com as telas: `lib/public-api/__tests__/allocations.calendar.test.ts` compara, dia a dia,
estes períodos com o calendário da máquina e com a aba "Calendário de Uso" da obra. Os períodos de
manutenção e trânsito são idênticos aos do calendário da máquina. As diferenças de cor que sobram
vêm de dias em que as duas telas discordam entre si; o relatório do teste lista cada caso.

### 3.5 `GET /events`

O log bruto, com os 16 tipos (inclusive `refueling`) e todos os status. Filtros: `machineId`
(como máquina ou como extensão), `siteId`, `eventType`, `status`, além dos de lista. Ordem:
`eventDate`, depois `createdAt`.

```json
{
  "id": "c756d0e7-0000-4000-8000-000000000006",
  "eventType": "start_allocation",
  "status": "approved",
  "machineId": "69be2a46-0000-4000-8000-000000000004",
  "siteId": "f5cb7a4b-0000-4000-8000-000000000005",
  "extensionId": null,
  "supplierId": "6f8e77d6-0000-4000-8000-000000000003",
  "machineTypeId": null,
  "eventDate": "2024-07-24T19:24:00.000Z",
  "endDate": "2026-04-29T00:00:00.000Z",
  "constructionType": "building",
  "lotBuildingNumber": "B-12",
  "downtimeReason": null,
  "downtimeDescription": null,
  "correctsEventId": null,
  "correctionDescription": null,
  "rejectionReason": null,
  "notes": "Entregue pela manhã",
  "hasRefueling": false,
  "sharepointLinks": [],
  "requestedByName": "J. Smith",
  "requestedAt": "2024-07-20T12:00:00.000Z",
  "validatedByName": null,
  "validatedAt": null,
  "generatesBackcharge": false,
  "backchargeSuppliers": [],
  "subcontractorReceiptLinks": [],
  "usedBy": ["subcontractor"],
  "allocationSubcontractors": ["Example Framing LLC"],
  "additionalMaintenanceInterventions": [],
  "createdBy": { "id": "a1b2c3d4-0000-4000-8000-000000000007", "name": "Maria Operadora" },
  "approvedBy": { "id": "a1b2c3d4-0000-4000-8000-000000000008", "name": "Carlos Admin" },
  "approvedAt": "2024-07-24T20:00:00.000Z",
  "createdAt": "2024-07-24T19:30:36.000Z",
  "updatedAt": "2024-07-24T20:00:00.000Z"
}
```

| Campo | Significado |
|---|---|
| `eventType` | tipo ([4.4](#44-eventtype)) |
| `status` | `pending` (aguarda aprovação), `approved`, `rejected` |
| `machineId` | máquina do evento; `null` em solicitação por categoria |
| `extensionId` | extensão anexada ou desanexada (`extension_attach`/`extension_detach`) |
| `machineTypeId` | categoria pedida em `request_allocation` sem máquina definida |
| `eventDate` | quando aconteceu |
| `endDate` | vencimento planejado (em alocação) |
| `correctsEventId`, `correctionDescription` | evento que este corrige e o motivo |
| `rejectionReason` | motivo da rejeição |
| `downtimeReason`, `downtimeDescription` | motivo e descrição da parada |
| `generatesBackcharge`, `backchargeSuppliers`, `subcontractorReceiptLinks` | manutenção corretiva cobrada de terceiros, de quem e recibos |
| `usedBy`, `allocationSubcontractors` | quem usa a máquina na obra |
| `additionalMaintenanceInterventions` | intervenções extras: `[{ id, type: preventive|corrective|other, title, description }]` |
| `requestedByName`, `requestedAt`, `validatedByName`, `validatedAt` | quem pediu e quem validou, como texto livre |
| `createdBy`, `approvedBy` | `{ id, name }` do usuário (nada além disso) |

### 3.6 `GET /refuelings` e `GET /refueling-templates`

`GET /refuelings?from=&to=` devolve eventos `refueling` no formato de `/events`, filtrando
`eventDate` pelo dia (UTC). Abastecimento pendente (`status: pending`) é o que ainda não foi confirmado.

`GET /refueling-templates`:

```json
{ "id": "...", "siteId": "...", "machineId": "...", "fuelSupplierId": "...", "dayOfWeek": 1,
  "timeOfDay": "07:30:00", "active": true, "notes": null, "createdAt": "...", "updatedAt": "..." }
```

`dayOfWeek`: 0 = domingo a 6 = sábado. `timeOfDay`: hora local da obra.

### 3.7 `GET /dashboard`

Os mesmos números de `/api/dashboard/stats` (os do dashboard do Machines), calculados na hora.

```json
{
  "totalMachines": 108, "allocatedMachines": 41, "availableMachines": 67,
  "maintenanceMachines": 7, "inTransitMachines": 0,
  "totalSites": 23, "activeSites": 21, "pendingEvents": 12,
  "ownedMachines": 17, "rentedMachines": 91,
  "calculatedAt": "2026-12-16T17:14:57.466Z"
}
```

| Campo | Regra (a mesma da tela) |
|---|---|
| `totalMachines` | máquinas ativas |
| `allocatedMachines` | ativas com alocação, trânsito ou manutenção em aberto |
| `availableMachines` | `totalMachines - allocatedMachines` |
| `maintenanceMachines`, `inTransitMachines` | em manutenção / em trânsito hoje |
| `ownedMachines`, `rentedMachines` | pela regra da tela: unidade começando com `P` é própria |
| `totalSites` | todas as obras; `activeSites`: ativas, sem a sede |
| `pendingEvents` | eventos com `status: pending` |

### 3.8 `GET /reports/{name}`

Ver [seção 5](#5-relatórios).

### 3.9 `GET /deletions`

```json
{ "data": [ { "resource": "allocation_event", "id": "...", "deletedAt": "2026-12-01T10:00:00.000Z" } ],
  "total": 1, "limit": 100, "offset": 0 }
```

`resource`: `site`, `machine`, `allocation_event`, `supplier`, `machine_type`, `refueling_template`.
Só registra o que foi apagado depois que a API entrou no ar.

---

## 4. Valores de status, kind e eventType

As cores são as que as telas do Machines usam hoje (claro / escuro).

### 4.1 `currentStatus` da máquina

| Valor | Significado | Cor no mapa |
|---|---|---|
| `available` | sem alocação aberta | cinza `#6B7280` / `#9CA3AF` |
| `allocated` | alocada, dentro do prazo | verde `#16A34A` / `#4ADE80` |
| `exceeded` | alocada, passou do vencimento planejado | vermelho `#DC2626` / `#F87171` |
| `maintenance` | parada em manutenção ou por outro motivo | laranja `#EA580C` / `#FB923C` |
| `in_transit` | saiu de uma obra e ainda não chegou na outra | roxo `#9333EA` / `#A78BFA` |
| `inactive` | máquina desativada | (não aparece no mapa) |

### 4.2 `kind` do período

| Valor | Significado | Cor no calendário da obra | Cor no calendário da máquina |
|---|---|---|---|
| `allocation` | máquina alocada na obra (já começou) | verde `emerald-500` | verde `green-500` |
| `scheduled` | alocação aprovada que começa no futuro | azul `blue-600` | (não mostra futuro) |
| `maintenance` | parada por manutenção (preventiva ou corretiva) | laranja `orange-600` | laranja `orange-500` |
| `downtime` | parada por outro motivo | laranja `orange-600` | laranja `orange-500` |
| `transit` | transporte entre obras | roxo `purple-600` | azul `blue-500` |

Dia de alocação depois do vencimento: vermelho `red-600` no calendário da obra.

### 4.3 `status` do período

Para `allocation` e `scheduled`, é o selo da lista do modal da obra:

| Valor | Selo na tela | Significado | Cor |
|---|---|---|---|
| `active` | Ativa | alocação em curso, dentro do prazo | verde `#16A34A` |
| `exceeded` | Ativa Excedida | em curso, passou do vencimento | vermelho `#DC2626` |
| `maintenance` | Manutenção | a máquina está parada hoje | laranja `#EA580C` |
| `in_transit` | Em trânsito | a máquina está a caminho desta obra | roxo `#9333EA` |
| `moved` | Movida | o ciclo segue aberto, mas a máquina foi para outra obra | rosa `#DB2777` |
| `scheduled` | Agendada | ainda não começou | azul `#2563EB` |
| `finished` | Encerrada | ciclo encerrado | índigo `#4F46E5` |

Para `maintenance`, `downtime` e `transit`: `active` (em aberto) ou `finished`.

### 4.4 `eventType`

| Valor | Na tela | Significado | Mexe no estado da máquina |
|---|---|---|---|
| `start_allocation` | Alocação de Máquina | início de alocação numa obra | sim |
| `end_allocation` | Fim de Alocação | fim da alocação (a máquina fica alocada até o fim desse dia) | sim |
| `extension_attach` | Alocação de Extensão | extensão anexada a uma máquina, ou extensão alocada sozinha numa obra | sim |
| `extension_detach` | Fim de Alocação de Extensão | extensão desanexada | sim |
| `downtime_start` | Início de Manutenção | início de parada | sim |
| `downtime_end` | Fim de Manutenção | fim de parada | sim |
| `transport_start` | Início de Transporte | saída para outra obra | sim |
| `transport_arrival` | Chegada em Obra | chegada na obra de destino | sim |
| `request_allocation` | Solicitação de Alocação | pedido de máquina (pode ser só a categoria) | não |
| `confirm_allocation` | (código) | confirmação de um pedido de alocação | não |
| `request_maintenance` | (código) | pedido de manutenção | não |
| `refueling` | Abastecimento | abastecimento (pendente até confirmar) | não |
| `monitoring` | (código) | registro de acompanhamento | não |
| `material_entry` | (código) | entrada de material | não |
| `product_exit` | (código) | saída de produto | não |
| `correction` | (código) | correção de um evento anterior (`correctsEventId`) | não |

"(código)": a tela não tem rótulo próprio e mostra o valor do `eventType`. Até dez/2026 só os oito
primeiros tipos da tabela e `request_allocation`/`refueling` aparecem nos dados.

Eventos `rejected` nunca entram no cálculo. Os `pending` entram no ciclo de alocação (lista da obra),
mas não nas cores dos calendários, que só usam aprovados.

### 4.5 `downtimeReason`

| Valor | Na tela | `kind` do período |
|---|---|---|
| `preventive`, `maintenance` | Preventiva | `maintenance` |
| `corrective`, `defect` | Corretiva | `maintenance` |
| outro valor | o próprio texto | `downtime` |

---

## 5. Relatórios

`GET /reports/{name}?from=AAAA-MM-DD&to=AAAA-MM-DD` ou `?allPeriod=true`.

A API chama a mesma rota interna que a tela de relatórios usa para gerar PDF e Excel, então as regras,
filtros e totais são os mesmos. A resposta tem `report`, `from`, `to`, `allPeriod` e os blocos do
relatório. Datas sem fuso são `AAAA-MM-DD`; instantes, ISO UTC. Não há PDF nem Excel aqui.

| `name` | Parâmetros extras | Blocos |
|---|---|---|
| `allocations` | (usa só `to`, padrão hoje: estado no fim desse dia; `from` é opcional) | `allocations` |
| `machine-history` | `machineId` (obrigatório) | `machine`, `events`, `allocationCycles` |
| `refueling-control` | | `events`, `templates`, `period` |
| `maintenance-time` | `provider`, `maintenanceCategory` (`all`, `preventive`, `corrective`) | `maintenanceEvents` |
| `allocation-credits` | | `summaryBySupplier`, `allocations` |
| `backcharges` | | `backcharges` |
| `events-by-site` | `siteIds` (lista separada por vírgula) | `sites` |

Limite de tempo: cada chamada tem 30 s. Hoje `allocation-credits` pode estourar na primeira chamada
depois de um período sem uso (resposta `504` da Vercel, fora do formato de erro da API); a segunda
responde em poucos segundos. Trate `504` como "tente de novo".

### `allocations` (situação das alocações)

`allocations[]`: `machineId`, `machineUnitNumber`, `machineDescription`, `machineType`,
`ownershipType`, `siteTitle`, `constructionType`, `lotBuildingNumber`, `status` (valores de
[4.1](#41-currentstatus-da-máquina)), `isInDowntime`, `attachedExtensions`, `allocationStart`,
`endDate` (vencimento), `daysRemaining` (negativo quando excedida), `validCost`, `creditAmount`.

### `machine-history` (histórico da máquina)

- `machine`: cadastro da máquina, com `machineType` e `supplier`.
- `events[]`: eventos da máquina no período (campos de [3.5](#35-get-events) em camelCase, `createdBy`
  é o id) com `site`, `extension` e `user { id, name }`.
- `allocationCycles[]`: `startEventId`, `endEventId`, `startDate`, `endDate`, `validCost`,
  `grossCost`, `creditAmount`, `rateSource`.

### `refueling-control` (controle de abastecimento)

- `events[]`: abastecimentos do período, com `machine { id, unitNumber, machineType, ownershipType }`,
  `site { id, title, address }` e `user { id, name }`. `status` `approved` = confirmado.
- `templates[]`: programação ativa (`dayOfWeek`, `timeOfDay`, `isActive`, `machine`, `site`).
- `period`: `{ start, end }` usados.

### `maintenance-time` (manutenções por máquina)

`maintenanceEvents[]`: `machineId`, `machineUnitNumber`, `machineType`, `ownershipType`, `startDate`,
`endDate`, `siteTitle`, `siteAddress`, `reason`, `reasonCategory`, `reasonLabel`, `description`,
`startNotes`, `endNotes`, `additionalMaintenances[]`, `userName` (quem abriu), `closedByName`,
`isOngoing`.

### `allocation-credits` (créditos de locação)

- `summaryBySupplier[]`: `supplierId`, `supplierName`, `machineTypes[]` com `machineType`,
  `creditDays`, `baseCreditDays`, `maintenanceCreditDays`, `totalCost`, `totalCreditAmount`.
- `allocations[]`: `allocationEventId`, `machineId`, `unitNumber`, `supplierId`, `supplierName`,
  `machineType`, `siteTitle`, `siteAddress`, `startDate`, `dueDate`, `endDate`, `isOngoing`,
  `baseCreditDays`, `maintenanceCreditDays`, `maintenancePeriods[] { startDate, endDate, days, description }`,
  `creditDays`, `totalDays`, `validDays`, `invalidDays`, `validCost`, `grossCost`, `creditAmount`,
  `rateSource`.

### `backcharges`

`backcharges[]`: paradas corretivas aprovadas marcadas para cobrança de terceiros. `id`, `eventDate`,
`downtimeReason`, `downtimeDescription`, `correctionDescription`, `backchargeSuppliers`,
`subcontractorReceiptLinks`, `notes`, `createdAt`, `machine { id, unitNumber, machineType }`,
`site { id, title, address }`, `supplier { id, name }`, `createdByUser { id, name }` e
`allocationCost` (custo da alocação vigente até a data do backcharge; contexto, não é o valor cobrado).

### `events-by-site` (eventos por obra)

`sites[]`: `site { id, title, address, city }` e `events[]` aprovados em ordem de data, com
`id`, `eventType`, `eventDate`, `endDate`, `downtimeReason`, `downtimeDescription`,
`generatesBackcharge`, `constructionType`, `lotBuildingNumber`, `status`, `machine`, `extension`,
`site`, `createdByUser { id, name }` e, nos eventos que abrem alocação, `allocationCost`.

---

## 6. Webhook

### Cadastro

Em **Configurações > Acesso à API > Webhooks**: URL (só `https://`), eventos (padrão: todos).
O segredo de assinatura aparece **uma vez**, na criação. O endpoint pode ser desligado e religado sem
perder o cadastro (enquanto desligado, nada é enfileirado para ele). **Enviar teste** manda um `ping`.

### Eventos

| Evento | Quando |
|---|---|
| `site.created`, `site.updated`, `site.deleted` | obra criada, alterada (inclusive arquivada) ou apagada |
| `machine.created`, `machine.updated`, `machine.deleted` | máquina criada, alterada ou apagada; `machine.updated` também sai quando um evento muda o estado calculado dela |
| `allocation_event.created` | evento registrado |
| `allocation_event.updated` | evento alterado (sem mudar para aprovado/rejeitado) |
| `allocation_event.approved`, `allocation_event.rejected` | evento aprovado / rejeitado |
| `allocation_event.deleted` | evento apagado |
| `supplier.changed` | fornecedor ou tabela de preço do fornecedor mudou (o custo das alocações pode mudar) |
| `machine_type.changed` | categoria mudou |
| `refueling.changed` | abastecimento ou programação de abastecimento mudou |
| `ping` | botão Enviar teste |

Os eventos nascem de triggers no banco, então valem para qualquer origem: tela, API, script ou
gravação direta. Um evento de alocação (qualquer tipo menos `refueling`) também gera `machine.updated`
para a máquina e para a extensão envolvida.

### Corpo

`POST` com JSON enxuto. Busque o dado na API depois.

```json
{
  "event": "allocation_event.approved",
  "occurredAt": "2026-12-16T14:03:22.120Z",
  "resource": { "type": "allocation_event", "id": "c756d0e7-0000-4000-8000-000000000006" },
  "related": { "machineId": "69be2a46-0000-4000-8000-000000000004", "siteId": "f5cb7a4b-0000-4000-8000-000000000005" },
  "changedBy": { "id": "a1b2c3d4-0000-4000-8000-000000000008", "name": "Carlos Admin" }
}
```

- `resource.type`: `site`, `machine`, `allocation_event`, `supplier`, `machine_type`,
  `refueling_template`, `ping`. Em `refueling.changed` vindo de abastecimento, o tipo é
  `allocation_event`; vindo de programação, `refueling_template`.
- `related`: `machineId` e `siteId` quando fazem sentido; pode ser `{}`.
- `changedBy`: quem fez a alteração (o aprovador, em `approved`/`rejected`), ou `null` quando o sistema
  não sabe (script, trigger).

### Cabeçalhos

| Cabeçalho | Valor |
|---|---|
| `X-Machines-Signature` | `sha256=<hex>`: HMAC-SHA256 do corpo bruto com o segredo |
| `X-Machines-Event` | o mesmo `event` do corpo |
| `X-Machines-Delivery` | id único da entrega (igual em todas as tentativas; use para não processar duas vezes) |
| `X-Machines-Timestamp` | instante ISO do envio desta tentativa |

### Verificar a assinatura

Calcule o HMAC sobre os **bytes recebidos**, antes de qualquer parse, e compare em tempo constante.

Node:

```js
import crypto from 'node:crypto'

export function isValid(rawBody, header, secret) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(header || '')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// Express: app.post('/webhooks/machines', express.raw({ type: 'application/json' }), (req, res) => {
//   if (!isValid(req.body, req.get('X-Machines-Signature'), process.env.MACHINES_WEBHOOK_SECRET)) return res.sendStatus(401)
//   const payload = JSON.parse(req.body)
//   res.sendStatus(204)
// })
```

Go:

```go
import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
)

func validSignature(body []byte, header, secret string) bool {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	expected := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(header))
}

func handler(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	if !validSignature(body, r.Header.Get("X-Machines-Signature"), secret) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
```

### Entrega e tentativas

- A gravação que originou o evento só enfileira (tabela `webhook_outbox`): a entrega nunca atrasa nem
  derruba a gravação.
- Um agendamento no banco (`pg_cron`, a cada 10 s) chama o despacho, que manda em até ~30 s.
- `2xx` = entregue. Qualquer outra resposta, redirecionamento, erro de rede ou 10 s sem resposta =
  falha, e a mesma entrega (mesmo corpo, mesmo `X-Machines-Delivery`) é tentada de novo.
- Espera entre tentativas: 30 s, 60 s, 2 min, 4 min, 8 min, 16 min, 32 min. São 8 tentativas no total
  (cerca de 1 h); depois disso a entrega fica como **falhou**.
- A ordem de chegada não é garantida: use `occurredAt` e, na dúvida, releia o recurso na API.
- **Entregas** na tela mostra cada entrega e cada tentativa (código HTTP e tempo de resposta). Uma
  entrega que falhou tem **Reenviar** (uma tentativa na hora, mesmo corpo e mesmo id).

---

## Implantação (para quem mantém o Machines)

1. Rodar `database/migrations/add_public_api.sql` no banco (tabelas, triggers e funções).
2. Depois do deploy, rodar `database/migrations/schedule_webhook_dispatch.sql` com a URL do Machines e a
   service role key (a rota de despacho se autentica com ela), para agendar o despacho.

Código: rotas em `app/api/public/v1`, regras em `lib/public-api` (períodos em `periods.ts`, recursos em
`resources.ts`, relatórios em `reports.ts`), webhook em `lib/webhooks/delivery.ts`, tela em
`app/components/ApiAccessPanel.tsx`. Regras dos calendários compartilhadas com as telas em `lib/calendar`.
