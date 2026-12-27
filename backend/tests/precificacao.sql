-- Rodar só na CÓPIA. Termina em ROLLBACK.
BEGIN;
CREATE SCHEMA tst; GRANT USAGE ON SCHEMA tst TO authenticated, anon, service_role;
CREATE TABLE tst.t (k text, v text); GRANT ALL ON tst.t TO authenticated, anon, service_role;
CREATE FUNCTION tst.eu(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v::uuid FROM tst.t WHERE k=_k $$;
CREATE FUNCTION tst.ok(c boolean, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF NOT COALESCE(c,false) THEN RAISE EXCEPTION 'FALHOU: %', m; END IF; RAISE NOTICE 'ok: %', m; END $$;
-- roda um comando e exige um código de erro
CREATE FUNCTION tst.erro(cmd text, cod text, m text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e text; BEGIN BEGIN EXECUTE cmd; EXCEPTION WHEN OTHERS THEN e := SQLSTATE; END;
  IF e IS DISTINCT FROM cod THEN RAISE EXCEPTION 'FALHOU: % (veio %)', m, COALESCE(e,'sem erro'); END IF; RAISE NOTICE 'ok: %', m; END $$;
DO $$ DECLARE a uuid; pa uuid; b uuid; pb uuid; BEGIN
  SELECT owner_id, id INTO a, pa FROM properties ORDER BY created_at LIMIT 1;
  SELECT owner_id, id INTO b, pb FROM properties WHERE owner_id <> a LIMIT 1;
  INSERT INTO tst.t VALUES ('a',a),('pa',pa),('b',b),('pb',pb),('cl',(SELECT cleaner_id FROM properties WHERE cleaner_id IS NOT NULL AND cleaner_id NOT IN (a,b) LIMIT 1));
END $$;
SELECT tst.ok(tst.eu('cl') IS NOT NULL, 'ha uma diarista real para o teste');
SELECT tst.ok(preco_link_valido('https://www.airbnb.com.br/rooms/123?x=1') AND preco_link_valido('https://www.booking.com/hotel/br/x.html'), 'links reais aceitos');
SELECT tst.ok(NOT preco_link_valido(u), 'recusa ' || u) FROM unnest(ARRAY['http://airbnb.com/rooms/1','https://airbnb.com.golpe.com/rooms/1','https://airbnb.com@golpe.com/x','https://meuairbnb.com/rooms/1','https://airbnb.com','javascript:alert(1)','https://golpe.com/?u=https://airbnb.com/rooms/1']) u;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('a'))::text, true);
SELECT tst.erro(format('INSERT INTO precos_config VALUES (%L, 300, 200)', tst.eu('pa')), '23514', 'maximo menor que minimo recusado');
INSERT INTO precos_config VALUES (tst.eu('pa'), 200, 500);
INSERT INTO precos_concorrentes (property_id, url) SELECT tst.eu('pa'), 'https://www.airbnb.com.br/rooms/'||g FROM generate_series(1,5) g;
SELECT tst.erro(format('INSERT INTO precos_concorrentes (property_id,url) VALUES (%L, %L)', tst.eu('pa'), 'https://www.airbnb.com.br/rooms/6'), '54000', 'sexto link recusado pelo banco');
SELECT tst.erro(format('INSERT INTO precos_config VALUES (%L, 1, 2)', tst.eu('pb')), '42501', 'A nao grava faixa no imovel de B');
SELECT tst.erro(format('INSERT INTO precos_concorrentes (property_id,url) VALUES (%L, %L)', tst.eu('pb'), 'https://www.airbnb.com.br/rooms/9'), '42501', 'A nao grava link no imovel de B');
SELECT tst.erro(format('INSERT INTO precos_sugestoes (property_id,data,valor_sugerido,motivo) VALUES (%L, current_date, 300, %L)', tst.eu('pa'), 'x'), '42501', 'anfitriao nao cria sugestao');
RESET ROLE; SET LOCAL ROLE service_role;
INSERT INTO precos_sugestoes (property_id,data,valor_sugerido,motivo) SELECT tst.eu('pa'), current_date+g, 300, 'teste' FROM generate_series(1,3) g;
SELECT tst.erro(format('INSERT INTO precos_sugestoes (property_id,data,valor_sugerido,motivo) VALUES (%L, current_date+9, 900, %L)', tst.eu('pa'), 'x'), '22023', 'sugestao fora da faixa recusada');
SELECT tst.erro(format('INSERT INTO precos_sugestoes (property_id,data,valor_sugerido,motivo) VALUES (%L, current_date+1, 310, %L)', tst.eu('pa'), 'x'), '23505', 'uma pendente por data');
INSERT INTO tst.t SELECT 's'||(data-current_date), id FROM precos_sugestoes WHERE property_id = tst.eu('pa');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('b'))::text, true);
SELECT tst.ok((SELECT count(*) FROM precos_config)+(SELECT count(*) FROM precos_concorrentes)+(SELECT count(*) FROM precos_sugestoes) = 0, 'B nao ve nada de A');
SELECT tst.erro(format('SELECT preco_decidir(%L, %L)', tst.eu('s1'), 'aprovar'), '42501', 'B nao decide sugestao de A');
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('cl'))::text, true);
SELECT tst.ok((SELECT count(*) FROM precos_config)+(SELECT count(*) FROM precos_concorrentes)+(SELECT count(*) FROM precos_sugestoes) = 0, 'diarista nao ve precos');
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('a'))::text, true);
SELECT tst.ok(preco_decidir(tst.eu('s1'),'aprovar') = 'aprovada', 'aprovar');
SELECT tst.ok(preco_decidir(tst.eu('s2'),'aprovar',350) = 'editada', 'aprovar com outro valor vira editada');
SELECT tst.ok(preco_decidir(tst.eu('s3'),'recusar') = 'recusada', 'recusar');
SELECT tst.erro(format('SELECT preco_decidir(%L, %L)', tst.eu('s1'), 'recusar'), '22023', 'nao decide duas vezes');
RESET ROLE; SET LOCAL ROLE anon;
SELECT tst.erro('SELECT count(*) FROM precos_sugestoes', '42501', 'anon nao le sugestoes');
SELECT tst.erro('SELECT count(*) FROM precos_concorrentes', '42501', 'anon nao le links');
RESET ROLE;
ROLLBACK;
