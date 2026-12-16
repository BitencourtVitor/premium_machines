-- Agenda o despacho do webhook (rodar depois do deploy, uma vez por ambiente).
-- Troque <APP_URL> pela URL pública do Machines e <SERVICE_ROLE_KEY> pela service role key do
-- Supabase (a mesma SUPABASE_SERVICE_ROLE_KEY do deploy).
-- Só chama o app quando há algo na fila: sem mudança, nenhuma requisição.

select cron.unschedule('webhook-dispatch') where exists (select 1 from cron.job where jobname = 'webhook-dispatch');

select cron.schedule('webhook-dispatch', '10 seconds', $cron$
  select net.http_post(
    url := '<APP_URL>/api/internal/webhooks/dispatch',
    headers := jsonb_build_object('Authorization', 'Bearer <SERVICE_ROLE_KEY>', 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  where exists (select 1 from public.webhook_outbox where fanned_out_at is null)
     or exists (select 1 from public.webhook_deliveries where status = 'pending' and next_attempt_at <= now() and (locked_until is null or locked_until < now()));
$cron$);
