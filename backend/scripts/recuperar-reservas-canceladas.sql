-- =============================================================================
-- Recuperação das reservas canceladas por engano pelo job-sync-ical
-- =============================================================================
-- Causa: o sync cancelava toda reserva que sumia do feed dentro da janela de 3
-- dias. O Airbnb tira a reserva do feed depois da saída, então estadias que
-- JÁ ACONTECERAM viraram "cancelled" com cancelled_at >= checkout_date.
-- (Corrigido no job-sync-ical: só cancela se o check-in ainda for futuro.)
--
-- ISTO É UM SCRIPT DE DADOS, NÃO UMA MIGRAÇÃO. Rodar só com OK do Paulo:
--   1) Ver o que seria feito (não grava nada):
--        psql ... -f recuperar-reservas-canceladas.sql
--   2) Aplicar só as reservas COM cadastro de hóspede:
--        psql ... -v aplicar=1 -f recuperar-reservas-canceladas.sql
--   3) Aplicar também as SEM cadastro (depois que o Paulo conferir a lista):
--        psql ... -v aplicar=1 -v incluir_sem_cadastro=1 -f recuperar-reservas-canceladas.sql
-- Em produção (VPS), como superusuário do banco:
--   docker exec -i hp-db psql -U supabase_admin -d postgres [-v ...] < este-arquivo.sql
--
-- Os gatilhos trg_reservation_notify_condo (e-mail à portaria) e
-- trg_reservation_to_task (cria limpeza cobrável) ficam DESLIGADOS só dentro desta
-- transação (session_replication_role = replica). Nada é enviado, nenhuma
-- limpeza é criada. Limpezas pendentes antigas apagadas pelo gatilho NÃO são
-- recriadas (não há como saber quais eram).
--
-- Volta atrás: as linhas alteradas ficam em private.recuperacao_reservas, com
-- o estado anterior; veja o final do arquivo.
-- =============================================================================
\set ON_ERROR_STOP on
\if :{?aplicar}
\else
  \set aplicar 0
\endif
\if :{?incluir_sem_cadastro}
\else
  \set incluir_sem_cadastro 0
\endif

BEGIN;

CREATE TABLE IF NOT EXISTS private.recuperacao_reservas (
  reservation_id      uuid PRIMARY KEY,
  recuperada_em       timestamptz NOT NULL DEFAULT now(),
  cancelled_at_antes  timestamptz,
  updated_at_antes    timestamptz,
  tinha_cadastro      boolean NOT NULL
);
REVOKE ALL ON private.recuperacao_reservas FROM PUBLIC;

CREATE TEMP TABLE cand ON COMMIT DROP AS
SELECT r.id, r.property_id, r.provider, r.checkin_date, r.checkout_date, r.guest_label,
       r.cancelled_at, r.updated_at,
       EXISTS (SELECT 1 FROM public.guest_registrations g WHERE g.reservation_id = r.id) AS tem_cadastro,
       EXISTS (SELECT 1 FROM public.reservations o
                WHERE o.property_id = r.property_id AND o.id <> r.id AND o.status = 'confirmed'
                  AND o.checkin_date < r.checkout_date AND o.checkout_date > r.checkin_date) AS sobrepoe_outra
  FROM public.reservations r
 WHERE r.status = 'cancelled'
   AND r.cancelled_at >= r.checkout_date;

\echo '=== Resumo ==='
SELECT count(*) AS total_candidatas,
       count(*) FILTER (WHERE tem_cadastro)     AS com_cadastro,
       count(*) FILTER (WHERE NOT tem_cadastro) AS sem_cadastro,
       count(*) FILTER (WHERE sobrepoe_outra)   AS sobrepoem_reserva_confirmada
  FROM cand;

\echo '=== SEM cadastro (para o Paulo conferir) ==='
SELECT c.checkin_date, c.checkout_date, c.provider, c.guest_label, c.id
  FROM cand c WHERE NOT c.tem_cadastro ORDER BY c.checkin_date;

\if :aplicar
  SET LOCAL session_replication_role = replica;   -- desliga gatilhos de usuário nesta transação

  WITH alvo AS (
    SELECT * FROM cand WHERE tem_cadastro OR :incluir_sem_cadastro = 1
  ), guarda AS (
    INSERT INTO private.recuperacao_reservas (reservation_id, cancelled_at_antes, updated_at_antes, tinha_cadastro)
    SELECT id, cancelled_at, updated_at, tem_cadastro FROM alvo
    ON CONFLICT (reservation_id) DO NOTHING
    RETURNING reservation_id
  )
  UPDATE public.reservations r
     SET status = 'confirmed', cancelled_at = NULL, updated_at = now()
    FROM alvo WHERE r.id = alvo.id;

  \echo '=== Aplicado (confira o número acima e COMMIT abaixo) ==='
  COMMIT;
\else
  \echo '=== Simulação: nada foi gravado ==='
  ROLLBACK;
\endif

-- VOLTAR ATRÁS (só se necessário):
--   BEGIN; SET LOCAL session_replication_role = replica;
--   UPDATE public.reservations r SET status='cancelled', cancelled_at=x.cancelled_at_antes, updated_at=x.updated_at_antes
--     FROM private.recuperacao_reservas x WHERE x.reservation_id = r.id;
--   COMMIT;
