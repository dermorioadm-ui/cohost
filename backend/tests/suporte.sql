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
INSERT INTO tst.t SELECT 'adm', user_id FROM user_roles WHERE role='admin' LIMIT 1;
-- garante A e B sem papel de admin, para medir o isolamento de verdade
DELETE FROM user_roles WHERE role='admin' AND user_id IN (tst.eu('a'), tst.eu('b'));
INSERT INTO user_roles (user_id, role) SELECT tst.eu(k),'owner' FROM unnest(ARRAY['a','b']) k ON CONFLICT DO NOTHING;
DO $$ DECLARE adm uuid := tst.eu('adm'); BEGIN
  IF adm IN (tst.eu('a'), tst.eu('b')) THEN
    SELECT user_id INTO adm FROM profiles WHERE user_id NOT IN (tst.eu('a'),tst.eu('b'),tst.eu('cl')) LIMIT 1;
    INSERT INTO user_roles (user_id, role) VALUES (adm, 'admin');
    UPDATE tst.t SET v = adm WHERE k='adm';
  END IF; END $$;
-- a copia e restaurada sem privilegios; estes sao os mesmos da producao
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT, INSERT ON storage.objects TO authenticated;
SET LOCAL ROLE authenticated;
SELECT tst.sou('a');
INSERT INTO tst.t SELECT 'c', suporte_abrir('Calendario parado', 'Nao atualiza', tst.eu('pa'), jsonb_build_array(tst.eu('a')||'/x.png'));
SELECT tst.ok((SELECT count(*) FROM suporte_mensagens WHERE chamado_id=tst.eu('c')) = 1, 'chamado nasce com a mensagem e o anexo');
SELECT tst.erro(format('SELECT suporte_abrir(%L,%L,%L)', 'Teste', 'x', tst.eu('pb')), '42501', 'imovel de outro anfitriao recusado');
SELECT tst.erro(format('SELECT suporte_responder(%L,%L,%L)', tst.eu('c'), 'x', jsonb_build_array(tst.eu('b')||'/x.png')), '22023', 'anexo de outro anfitriao recusado');
SELECT tst.erro(format('SELECT suporte_responder(%L,%L,%L,true)', tst.eu('c'), 'x', '[]'), '42501', 'anfitriao nao fala como equipe');
SELECT tst.erro(format('INSERT INTO suporte_mensagens (chamado_id,autor,texto) VALUES (%L,%L,%L)', tst.eu('c'), 'equipe', 'x'), '42501', 'sem escrita direta');
INSERT INTO storage.objects (bucket_id, name) VALUES ('suporte-anexos', tst.eu('a')||'/x.png');
SELECT tst.erro(format('INSERT INTO storage.objects (bucket_id,name) VALUES (%L,%L)', 'suporte-anexos', tst.eu('b')||'/y.png'), '42501', 'nao envia anexo na pasta de B');
SELECT tst.sou('b');
SELECT tst.ok((SELECT count(*) FROM suporte_chamados)+(SELECT count(*) FROM suporte_mensagens)+(SELECT count(*) FROM storage.objects WHERE bucket_id='suporte-anexos') = 0, 'B nao ve chamado, mensagem nem anexo de A');
SELECT tst.erro(format('SELECT suporte_responder(%L,%L)', tst.eu('c'), 'x'), '42501', 'B nao responde chamado de A');
SELECT tst.erro(format('SELECT suporte_status(%L,%L)', tst.eu('c'), 'resolvido'), '42501', 'B nao resolve chamado de A');
SELECT tst.sou('cl');
SELECT tst.ok((SELECT count(*) FROM suporte_chamados) = 0, 'diarista nao ve chamados');
SELECT tst.erro('SELECT suporte_abrir(''Teste'',''x'')', '42501', 'diarista nao abre chamado');
SELECT tst.sou('adm');
SELECT suporte_responder(tst.eu('c'), 'Ja vimos', '[]', true);
SELECT tst.ok((SELECT status FROM suporte_chamados WHERE id=tst.eu('c')) = 'respondido', 'equipe responde e o status muda');
SELECT tst.sou('a');
SELECT suporte_status(tst.eu('c'), 'resolvido');
SELECT suporte_responder(tst.eu('c'), 'Voltou o problema');
SELECT tst.ok((SELECT status FROM suporte_chamados WHERE id=tst.eu('c')) = 'aberto', 'nova mensagem reabre');
SELECT tst.erro(format('SELECT suporte_agente_token(%L)', tst.eu('c')), '42501', 'anfitriao nao cria token de agente');
RESET ROLE;
SELECT tst.ok((SELECT count(*) FROM notifications WHERE template='suporte-resposta' AND entity_id=tst.eu('c')::text AND to_user_id=tst.eu('a')) = 1, 'anfitriao avisado da resposta');
SELECT tst.ok((SELECT count(*) FROM notifications WHERE template='suporte-novo' AND entity_id=tst.eu('c')::text AND to_user_id=tst.eu('adm')) = 2, 'equipe avisada das duas mensagens');
SET LOCAL ROLE service_role;
CREATE TEMP TABLE tk AS SELECT suporte_agente_token(tst.eu('c')) AS x;
SELECT tst.ok(suporte_agente_contexto('falso') IS NULL, 'token falso nao le nada');
SELECT tst.ok(suporte_agente_contexto(x)::text NOT LIKE '%'||tst.eu('pb')||'%' AND suporte_agente_contexto(x)::text LIKE '%'||tst.eu('pa')||'%', 'agente ve so os imoveis daquele anfitriao') FROM tk;
SELECT tst.ok(suporte_agente_contexto(x)::text !~ 'ai_config|ai_prompt|wifi|lock|url|email|phone', 'agente nao recebe senha, link nem contato') FROM tk;
SELECT suporte_agente_responder(x, 'Oi') FROM tk;
SELECT tst.ok((SELECT count(*) FROM suporte_mensagens WHERE chamado_id=tst.eu('c') AND autor='agente') = 1, 'agente responde identificado');
UPDATE suporte_agente_acessos SET expira_em = now() - interval '1 second';
SELECT tst.erro(format('SELECT suporte_agente_responder(%L,%L)', x, 'x'), '42501', 'token vencido nao responde') FROM tk;
RESET ROLE; SET LOCAL ROLE anon;
SELECT tst.erro('SELECT count(*) FROM suporte_chamados', '42501', 'anon nao le');
RESET ROLE;
ROLLBACK;
