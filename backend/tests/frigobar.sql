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

CREATE FUNCTION tst.sou(k text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu(k))::text, true) $$;
CREATE FUNCTION tst.qtd(k text) RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ SELECT quantidade FROM public.frigobar_itens WHERE id = tst.eu(k) $$;
DO $$ DECLARE copia uuid; t uuid; BEGIN
  UPDATE properties SET parent_property_id = NULL WHERE id = tst.eu('pa');
  INSERT INTO properties (owner_id, name, parent_property_id, cleaner_id) VALUES (tst.eu('a'), 'Copia', tst.eu('pa'), tst.eu('cl')) RETURNING id INTO copia;
  INSERT INTO cleaning_tasks (property_id, cleaner_id, checkout_date) VALUES (copia, tst.eu('cl'), app_today() - 400) RETURNING id INTO t;
  INSERT INTO tst.t VALUES ('copia', copia), ('task', t);
  INSERT INTO cleaning_tasks (property_id, cleaner_id, checkout_date) VALUES (copia, tst.eu('cl'), app_today() + 400) RETURNING id INTO t;
  INSERT INTO tst.t VALUES ('futura', t);
END $$;
CREATE TABLE tst.antes AS SELECT contrato_efetivo(tst.eu('pa'),'pt') AS c;
SELECT tst.ok((SELECT c->>'corpo' FROM tst.antes) NOT LIKE '%FRIGOBAR%', 'sem itens o contrato nao ganha anexo');

SET LOCAL ROLE authenticated;
SELECT tst.sou('a');
INSERT INTO tst.t SELECT 'agua', frigobar_item_salvar(tst.eu('pa'), NULL, 'Agua', 5, 2, 6);
INSERT INTO tst.t SELECT 'coca', frigobar_item_salvar(tst.eu('copia'), NULL, 'Coca', 8.5, 2, 4);
SELECT tst.ok(jsonb_array_length(frigobar_estado(tst.eu('copia'))->'itens') = 2, 'copia do anuncio divide o mesmo frigobar');
SELECT tst.erro(format('SELECT frigobar_item_salvar(%L, NULL, %L, 1, 0, 1)', tst.eu('pa'), 'agua'), '23505', 'item repetido recusado');
SELECT tst.erro(format('SELECT frigobar_item_salvar(%L, NULL, %L, 1, 0, 1)', tst.eu('pb'), 'x'), '42501', 'A nao cria item na unidade de B');
SELECT tst.ok(frigobar_movimentar(tst.eu('pa'), tst.eu('agua'), 'entrada', 4) = 10, 'entrada soma');
SELECT tst.ok(frigobar_movimentar(tst.eu('pa'), tst.eu('agua'), 'ajuste', 9, 'quebrou') = 9, 'ajuste fixa o estoque real');
SELECT tst.erro(format('SELECT frigobar_movimentar(%L, %L, %L, 99)', tst.eu('pa'), tst.eu('agua'), 'consumo'), '23514', 'estoque nao fica negativo');
SELECT tst.erro(format('UPDATE frigobar_itens SET quantidade = 1 WHERE id = %L', tst.eu('agua')), '42501', 'estoque nao se altera direto');
SELECT tst.erro('DELETE FROM frigobar_movimentos', '42501', 'historico nao se apaga');
RESET ROLE;
SELECT tst.ok(contrato_efetivo(tst.eu('copia'),'pt')->>'corpo' LIKE '%ANEXO - FRIGOBAR%- 9 x Agua: R$ 5,00%- 4 x Coca: R$ 8,50', 'contrato leva quantidade e preco');
SELECT tst.ok(contrato_efetivo(tst.eu('pa'),'en')->>'corpo' LIKE '%ANNEX - MINIBAR%', 'anexo no idioma do contrato');
SET LOCAL ROLE anon;
SELECT tst.ok(contrato_do_imovel((SELECT v FROM tst.t WHERE k='slug'),'pt') IS NULL, 'slug vazio nao devolve nada');
RESET ROLE;
SELECT tst.ok(contrato_do_imovel((SELECT public_slug FROM properties WHERE id=tst.eu('pa')),'pt')->>'corpo' = contrato_efetivo(tst.eu('pa'),'pt')->>'corpo', 'tela do hospede = texto do PDF');

SET LOCAL ROLE authenticated;
SELECT tst.sou('cl');
SELECT tst.ok((SELECT count(*) FROM frigobar_itens)+(SELECT count(*) FROM frigobar_movimentos) = 0, 'diarista nao le as tabelas');
SELECT tst.ok(frigobar_da_limpeza(tst.eu('task'))::text !~ 'preco|quantidade|esperado', 'diarista nao recebe preco nem esperado');
SELECT tst.erro(format('SELECT frigobar_conferir(%L, %L)', tst.eu('task'), jsonb_build_object(tst.eu('agua')::text, 7)), '22023', 'contagem incompleta recusada');
SELECT tst.erro(format('SELECT frigobar_conferir(%L, %L)', tst.eu('futura'), '{}'), '22023', 'limpeza futura recusada');
SELECT tst.erro(format('SELECT frigobar_estado(%L)', tst.eu('pa')), '42501', 'diarista nao abre a tela do dono');
SELECT frigobar_conferir(tst.eu('task'), jsonb_build_object(tst.eu('agua')::text, 7, tst.eu('coca')::text, 4));
SELECT frigobar_conferir(tst.eu('task'), jsonb_build_object(tst.eu('agua')::text, 6, tst.eu('coca')::text, 5));
SELECT tst.ok(tst.qtd('agua') = 9, 'contar nao mexe no estoque');
RESET ROLE;
INSERT INTO tst.t SELECT 'conf', id FROM frigobar_conferencias WHERE cleaning_task_id = tst.eu('task');
SELECT tst.ok((SELECT count(*) FROM notifications WHERE template='frigobar-conferido' AND entity_id = tst.eu('conf')::text) = 1, 'um aviso ao dono, mesmo recontando');
SET LOCAL ROLE authenticated;
SELECT tst.sou('b');
SELECT tst.ok((SELECT count(*) FROM frigobar_itens)+(SELECT count(*) FROM frigobar_conferencias)+(SELECT count(*) FROM frigobar_conferencia_itens)+(SELECT count(*) FROM frigobar_movimentos) = 0, 'B nao ve o frigobar de A');
SELECT tst.erro(format('SELECT frigobar_confirmar(%L, %L)', tst.eu('conf'), '{}'), '42501', 'B nao confirma consumo de A');
SELECT tst.erro(format('SELECT frigobar_da_limpeza(%L)', tst.eu('task')), '42501', 'B nao abre a limpeza de A');
SELECT tst.sou('a');
SELECT tst.erro(format('SELECT frigobar_confirmar(%L, %L)', tst.eu('conf'), jsonb_build_object(tst.eu('agua')::text, 4, tst.eu('coca')::text, 0)), '22023', 'consumo maior que a falta recusado');
SELECT frigobar_confirmar(tst.eu('conf'), jsonb_build_object(tst.eu('agua')::text, 2, tst.eu('coca')::text, 0));
SELECT tst.ok(tst.qtd('agua') = 6 AND tst.qtd('coca') = 5, 'apos confirmar, estoque = contado');
SELECT tst.ok((SELECT sum(delta) FROM frigobar_movimentos WHERE conferencia_id=tst.eu('conf') AND item_id=tst.eu('agua') AND tipo='consumo') = -2
  AND (SELECT sum(delta) FROM frigobar_movimentos WHERE conferencia_id=tst.eu('conf') AND item_id=tst.eu('agua') AND tipo='ajuste') = -1, 'consumo confirmado e diferenca ficam separados');
SELECT tst.ok((SELECT bool_and(i.quantidade = (SELECT sum(delta) FROM frigobar_movimentos m WHERE m.item_id=i.id)) FROM frigobar_itens i), 'estoque = soma do historico');
SELECT tst.erro(format('SELECT frigobar_confirmar(%L, %L)', tst.eu('conf'), '{}'), '22023', 'nao confirma duas vezes');
SELECT tst.sou('cl');
SELECT tst.erro(format('SELECT frigobar_conferir(%L, %L)', tst.eu('task'), jsonb_build_object(tst.eu('agua')::text, 1, tst.eu('coca')::text, 1)), '22023', 'diarista nao muda depois de confirmado');
RESET ROLE; SET LOCAL ROLE anon;
SELECT tst.erro('SELECT count(*) FROM frigobar_itens', '42501', 'anon nao le');
RESET ROLE;
ROLLBACK;
