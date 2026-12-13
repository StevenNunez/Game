-- El mundo avanza aunque nadie entre: cada 10 minutos se resuelven asaltos,
-- regresos y órdenes permanentes de los jugadores ausentes.
create extension if not exists pg_cron;

select cron.schedule('pleamar-tick', '*/10 * * * *', $$select public.world_tick()$$);
