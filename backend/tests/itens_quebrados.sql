-- Teste da etapa 3 (rodar numa COPIA do banco, nunca em producao):
--   docker exec -i <container-copia> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < itens_quebrados.sql
-- Tudo termina em ROLLBACK.
BEGIN;
CREATE SCHEMA tst;
GRANT USAGE ON SCHEMA tst TO authenticated, anon, service_role;
CREATE TABLE tst._t (k text, v text);
GRANT ALL ON tst._t TO authenticated, anon, service_role;
CREATE FUNCTION tst.eu(_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM tst._t WHERE k=_k $$;
CREATE FUNCTION tst.ok(_cond boolean, _msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT COALESCE(_cond,false) THEN RAISE EXCEPTION 'FALHOU: %', _msg; END IF; RAISE NOTICE 'ok: %', _msg; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tst TO authenticated, anon, service_role;

DO $$
DECLARE dono_a uuid; dono_b uuid; reg uuid; prop uuid; cl uuid;
BEGIN
  SELECT p.owner_id, g.id, g.property_id INTO dono_a, reg, prop
    FROM guest_registrations g JOIN properties p ON p.id = g.property_id
   ORDER BY g.created_at DESC LIMIT 1;
  SELECT owner_id INTO dono_b FROM properties WHERE owner_id <> dono_a LIMIT 1;
  SELECT cleaner_id INTO cl FROM properties WHERE cleaner_id IS NOT NULL LIMIT 1;
  INSERT INTO tst._t VALUES ('a',dono_a::text),('b',dono_b::text),('reg',reg::text),('prop',prop::text),('cl',cl::text);
  CREATE TEMP TABLE _assin AS SELECT md5(string_agg(x::text, '|' ORDER BY id)) h, count(*) n FROM assinaturas x;
  CREATE TEMP TABLE _termos AS SELECT md5(string_agg(t::text, '|' ORDER BY id)) h FROM term_versions t WHERE version <> '4.0';
END $$;

-- ---- prazo: sem "Cheguei" conta do check-in previsto -------------------------
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; pz record; tz text := public.app_setting('timezone','America/Sao_Paulo'); ini timestamptz := now() - interval '1 hour'; BEGIN
  UPDATE guest_registrations SET chegada_confirmada_em = NULL, checkin_date = (ini AT TIME ZONE tz)::date,
         checkout_date = (ini AT TIME ZONE tz)::date + 3 WHERE id = r;
  UPDATE properties SET checkin_time = date_trunc('second', (ini AT TIME ZONE tz)::time) WHERE id = tst.eu('prop')::uuid;
  SELECT * INTO pz FROM item_prazo(r);
  PERFORM tst.ok(pz.base = 'checkin_previsto' AND abs(extract(epoch FROM pz.limite_em - (ini + interval '2 hours'))) < 2,
                 'sem Cheguei: limite = check-in previsto + 2h');
END $$;

SET LOCAL ROLE service_role;

-- ---- relato no prazo --------------------------------------------------------
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; prop uuid := tst.eu('prop')::uuid; id1 uuid := gen_random_uuid(); x jsonb; BEGIN
  x := item_quebrado_registrar(id1, r, 'Cadeira', 'Perna quebrada', jsonb_build_array(prop||'/'||id1||'/1.jpg'));
  PERFORM tst.ok((x->>'fora_do_prazo')::boolean = false AND x->>'base' = 'checkin_previsto', 'relato 1h apos o previsto: no prazo');
  PERFORM tst.ok((SELECT reportado_em FROM itens_quebrados WHERE id=id1) = now(), 'horario do relato e o do servidor');
  PERFORM tst.ok((SELECT registration_id FROM itens_quebrados WHERE id=id1) = r, 'relato vinculado a estadia');
END $$;

-- ---- atrasado: aceito e marcado ---------------------------------------------
RESET ROLE;
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; tz text := public.app_setting('timezone','America/Sao_Paulo'); ini timestamptz := now() - interval '3 hours'; BEGIN
  UPDATE guest_registrations SET checkin_date = (ini AT TIME ZONE tz)::date WHERE id = r;
  UPDATE properties SET checkin_time = date_trunc('second', (ini AT TIME ZONE tz)::time) WHERE id = tst.eu('prop')::uuid;
END $$;
SET LOCAL ROLE service_role;
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; id2 uuid := gen_random_uuid(); x jsonb; BEGIN
  x := item_quebrado_registrar(id2, r, 'Tela da TV', 'Rachada', '[]'::jsonb);
  PERFORM tst.ok((x->>'fora_do_prazo')::boolean = true, 'relato 3h apos o previsto: aceito e marcado fora do prazo');
  INSERT INTO tst._t VALUES ('item_tarde', id2::text);
END $$;

-- ---- Cheguei: idempotente, vale o primeiro toque, e a conta passa a ser dele --
RESET ROLE;
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; tz text := public.app_setting('timezone','America/Sao_Paulo'); BEGIN
  UPDATE guest_registrations SET checkin_date = (now() AT TIME ZONE tz)::date - 1, checkout_date = (now() AT TIME ZONE tz)::date + 2 WHERE id = r;
END $$;
SET LOCAL ROLE service_role;
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; prop uuid := tst.eu('prop')::uuid; c1 jsonb; c2 jsonb; id3 uuid := gen_random_uuid(); x jsonb; BEGIN
  c1 := guest_chegada(r);
  PERFORM tst.ok(NOT (c1->>'ja_registrada')::boolean AND c1->>'base' = 'cheguei', 'Cheguei registra e vira a base do prazo');
  PERFORM tst.ok((c1->>'chegada_em')::timestamptz = now(), 'Cheguei usa o horario do servidor');
  PERFORM pg_sleep(0.01);
  c2 := guest_chegada(r);
  PERFORM tst.ok((c2->>'ja_registrada')::boolean AND c2->>'chegada_em' = c1->>'chegada_em', 'segundo toque nao muda o horario (nao empurra o prazo)');
  PERFORM tst.ok((c1->>'limite_em')::timestamptz = (c1->>'chegada_em')::timestamptz + interval '2 hours', 'limite = Cheguei + 2h');
  x := item_quebrado_registrar(id3, r, 'Torneira', 'Pingando', '[]'::jsonb);
  PERFORM tst.ok((x->>'fora_do_prazo')::boolean = false AND x->>'base' = 'cheguei', 'relato logo apos o Cheguei: no prazo, base Cheguei');
  INSERT INTO tst._t VALUES ('item_ok', id3::text);
END $$;

-- ---- Cheguei fora da janela da estadia --------------------------------------
RESET ROLE;
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; tz text := public.app_setting('timezone','America/Sao_Paulo'); BEGIN
  UPDATE guest_registrations SET chegada_confirmada_em = NULL, checkin_date = (now() AT TIME ZONE tz)::date + 5, checkout_date = (now() AT TIME ZONE tz)::date + 8 WHERE id = r;
END $$;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  BEGIN PERFORM guest_chegada(tst.eu('reg')::uuid); RAISE EXCEPTION 'FALHOU: Cheguei antes do check-in';
  EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: Cheguei antes do dia do check-in e recusado'; END;
END $$;

-- ---- validacoes --------------------------------------------------------------
DO $$ DECLARE r uuid := tst.eu('reg')::uuid; prop uuid := tst.eu('prop')::uuid; i uuid := gen_random_uuid(); BEGIN
  BEGIN PERFORM item_quebrado_registrar(i, r, 'x', 'y', '["a","b","c","d","e","f"]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: mais de 5 fotos recusado'; END;
  BEGIN PERFORM item_quebrado_registrar(i, r, 'x', 'y', jsonb_build_array('outro-imovel/'||i||'/1.jpg')); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: foto fora da pasta do imovel recusada'; END;
  BEGIN PERFORM item_quebrado_registrar(i, r, '  ', 'y', '[]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok: item vazio recusado'; END;
  BEGIN PERFORM item_quebrado_registrar(i, gen_random_uuid(), 'x', 'y', '[]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok: estadia inexistente recusada'; END;
  FOR n IN 1..20 LOOP BEGIN PERFORM item_quebrado_registrar(gen_random_uuid(), r, 'i'||n, 'd', '[]'::jsonb); EXCEPTION WHEN program_limit_exceeded THEN EXIT; END; END LOOP;
  PERFORM tst.ok((SELECT count(*) FROM itens_quebrados WHERE registration_id = r) = 20, 'limite de 20 relatos por estadia');
END $$;

-- ---- imutabilidade -----------------------------------------------------------
RESET ROLE;
DO $$ BEGIN
  BEGIN UPDATE itens_quebrados SET descricao = 'adulterada' WHERE id = tst.eu('item_tarde')::uuid; RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: descricao do relato nao pode ser alterada'; END;
  BEGIN UPDATE itens_quebrados SET fora_do_prazo = false WHERE id = tst.eu('item_tarde')::uuid; RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: "fora do prazo" nao pode ser desmarcado'; END;
  BEGIN UPDATE itens_quebrados SET reportado_em = now() + interval '1 day' WHERE id = tst.eu('item_ok')::uuid; RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: horario do relato nao pode ser alterado'; END;
END $$;

-- ---- permissoes entre anfitrioes, diarista e hospede -------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('a'), 'role','authenticated')::text, true);
DO $$ BEGIN
  PERFORM tst.ok((SELECT count(*) FROM itens_quebrados) >= 2, 'dono ve os relatos do proprio imovel');
  PERFORM item_quebrado_status(tst.eu('item_ok')::uuid, 'visto');
  PERFORM tst.ok((SELECT status FROM itens_quebrados WHERE id = tst.eu('item_ok')::uuid) = 'visto', 'dono marca como visto');
  BEGIN UPDATE itens_quebrados SET status='resolvido'; RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: dono nao escreve direto na tabela'; END;
  BEGIN PERFORM item_quebrado_registrar(gen_random_uuid(), tst.eu('reg')::uuid, 'x','y','[]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: dono nao registra relato em nome do hospede'; END;
END $$;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('b'), 'role','authenticated')::text, true);
DO $$ BEGIN
  PERFORM tst.ok((SELECT count(*) FROM itens_quebrados) = 0, 'outro anfitriao nao ve relatos');
  BEGIN PERFORM item_quebrado_status(tst.eu('item_ok')::uuid, 'resolvido'); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: outro anfitriao nao muda status'; END;
END $$;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('cl'), 'role','authenticated')::text, true);
DO $$ BEGIN
  PERFORM tst.ok((SELECT count(*) FROM itens_quebrados) = 0, 'diarista nao ve relatos');
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM count(*) FROM itens_quebrados; RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao le a tabela'; END;
  BEGIN PERFORM guest_chegada(tst.eu('reg')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao chama guest_chegada (so o servidor)'; END;
  BEGIN PERFORM item_quebrado_registrar(gen_random_uuid(), tst.eu('reg')::uuid, 'x','y','[]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao registra relato direto'; END;
END $$;
RESET ROLE;

-- ---- assinados e termos vigentes nao mudaram ---------------------------------
DO $$ BEGIN
  PERFORM tst.ok((SELECT md5(string_agg(x::text, '|' ORDER BY id)) FROM assinaturas x) = (SELECT h FROM _assin),
                 'assinaturas (PDFs assinados) identicas: nada foi alterado');
  PERFORM tst.ok((SELECT md5(string_agg(t::text, '|' ORDER BY id)) FROM term_versions t WHERE version <> '4.0') = (SELECT h FROM _termos),
                 'termos vigentes (3.0 e demais) identicos');
  PERFORM tst.ok((SELECT count(*) FROM term_versions WHERE version = '4.0' AND active) = 0, 'termo 4.0 esta INATIVO');
END $$;

-- ---- ativando a 4.0 (so aqui dentro): o editor de contrato continua funcionando ---
UPDATE term_versions SET active = false WHERE kind='cadastro_hospede' AND version='3.0';
UPDATE term_versions SET active = true  WHERE kind='cadastro_hospede' AND version='4.0';
DO $$ DECLARE d jsonb; BEGIN
  d := public.contrato_padrao_partes();
  PERFORM tst.ok(jsonb_array_length(d->'editaveis') = 9 AND d->'fixos' ? 'identificacao' AND d->'fixos' ? 'imagem' AND d->'fixos' ? 'assinatura',
                 'com a 4.0 ativa: 9 clausulas editaveis + 3 blocos fixos (editor de contrato segue valendo)');
  PERFORM tst.ok((SELECT bool_or(c->>'titulo' = 'ITENS QUEBRADOS OU COM DEFEITO NA CHEGADA') FROM jsonb_array_elements(d->'editaveis') c),
                 'a clausula de itens quebrados aparece entre as editaveis do padrao');
END $$;
ROLLBACK;
