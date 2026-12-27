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

CREATE FUNCTION tst.rx(id text, tel text, txt text, em timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT whatsapp_receber(id, tel, txt, 'text', em) $$;
CREATE FUNCTION tst.reg(k text, prop uuid, ini int, fim int, tel text, prim boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r uuid; BEGIN
  SELECT v::uuid INTO r FROM tst.t WHERE t.k = reg.k;
  IF r IS NULL THEN
    INSERT INTO guest_registrations (property_id, checkin_date, checkout_date, term_version_id) VALUES (prop, app_today()+ini, app_today()+fim, (SELECT id FROM term_versions LIMIT 1)) RETURNING id INTO r;
    INSERT INTO tst.t VALUES (k, r); END IF;
  INSERT INTO guest_people (registration_id, full_name, email, phone_e164, is_primary) VALUES (r, 'Teste '||tel, 'x@x.co', tel, prim);
END $$;
UPDATE profiles SET subscription_status='active' WHERE user_id IN (tst.eu('a'), tst.eu('b'));
UPDATE properties SET parent_property_id=NULL, ai_enabled=true, ai_config='{"lock":"4821#","access":"cofre 7755","wifi":"casa / 4821#abc","rules":"sem festa"}' WHERE id IN (tst.eu('pa'), tst.eu('pb'));
SELECT tst.ok(telefone_canonico('552188887777')='5521988887777' AND telefone_canonico('5521988887777')='5521988887777' AND telefone_canonico('+55 21 8888-7777')='5521988887777', 'nono digito completado');
SELECT tst.ok(telefone_canonico('552133334444')='552133334444' AND telefone_canonico('+351912345678')='351912345678', 'fixo e estrangeiro intactos');
SELECT tst.ok(NOT whatsapp_ativo(), 'nasce desligado');

SELECT tst.reg('r1', tst.eu('pa'), 0, 3, '5521900000001');
SELECT tst.reg('r1', tst.eu('pa'), 0, 3, '5521900000002', false);
SELECT tst.reg('r2', tst.eu('pa'), 10, 13, '5521900000003');
SELECT tst.reg('r3', tst.eu('pb'), 20, 23, '5521900000003');
SELECT tst.reg('r4', tst.eu('pa'), -9, -5, '5521900000004');

SELECT tst.ok(tst.rx('m0','5511977776666','oi') = '{"acao":"sem_estadia"}', 'desconhecido nao recebe nenhum dado');
SELECT tst.ok(tst.rx('m1','5521900000004','oi') = '{"acao":"sem_estadia"}', 'estadia encerrada = sem estadia');
CREATE TEMP TABLE x AS SELECT tst.rx('m2','552100000001','qual a senha?') r;  -- sem o nono digito, mas 0 nao e celular
SELECT tst.ok((SELECT r->>'acao' FROM x)='sem_estadia', 'numero que nao e celular nao casa');
TRUNCATE x; INSERT INTO x SELECT tst.rx('m3','5521900000001','qual a senha?');
SELECT tst.ok((SELECT r->>'acao' FROM x)='ia', 'uma estadia: vai para a IA');
INSERT INTO tst.t SELECT 's1', r->>'session_id' FROM x;
SELECT tst.ok(tst.rx('m3','5521900000001','qual a senha?')->>'acao'='duplicada' AND (SELECT count(*) FROM guest_messages WHERE session_id=tst.eu('s1'))=1, 'reenvio da Meta nao duplica');
SELECT tst.ok(assistente_contexto(tst.eu('s1'))->>'info' LIKE '%4821#%', 'titular no dia recebe a senha');
INSERT INTO tst.t SELECT 's2', tst.rx('m4','5521900000002','senha?')->>'session_id';
SELECT tst.ok(tst.eu('s2')<>tst.eu('s1') AND assistente_contexto(tst.eu('s2'))::text !~ '4821#|7755', 'acompanhante: conversa separada e sem senha, nem repetida no wifi');
SELECT tst.ok(assistente_contexto(tst.eu('s2'))->>'info' LIKE '%sem festa%', 'acompanhante recebe o resto');

TRUNCATE x; INSERT INTO x SELECT tst.rx('m5','5521900000003','tem garagem?');
SELECT tst.ok((SELECT r->>'acao'='escolher' AND jsonb_array_length(r->'opcoes')=2 FROM x), 'duas estadias: pergunta qual');
SELECT tst.ok(tst.rx('m6','5521900000003','9')->>'acao'='escolher', 'opcao inexistente pergunta de novo');
TRUNCATE x; INSERT INTO x SELECT tst.rx('m7','5521900000003','2');
SELECT tst.ok((SELECT r->>'acao'='ia' AND r->>'texto'='tem garagem?' FROM x), 'escolheu: responde a pergunta original');
INSERT INTO tst.t SELECT 's3', r->>'session_id' FROM x;
SELECT tst.ok((SELECT property_id FROM guest_sessions WHERE id=tst.eu('s3'))=tst.eu('pb'), 'roteado para o imovel escolhido');
SELECT tst.ok(assistente_contexto(tst.eu('s3'))::text !~ '4821#|7755', 'titular longe do check-in nao recebe a senha');
SELECT tst.ok(tst.rx('m8','5521900000003','e piscina?')->>'session_id'=tst.eu('s3')::text, 'lembra a escolha');
SELECT tst.ok(tst.rx('m9','5521900000003','trocar')->>'acao'='escolher', 'pode trocar');

SELECT tst.ok(assistente_preparar(tst.eu('s1'),'resposta') IS NOT NULL, 'IA responde enquanto nao assumiram');
SELECT conversa_avisar(tst.eu('s1'),'nao_sabe','x'); SELECT conversa_avisar(tst.eu('s1'),'nao_sabe','y');
SELECT tst.ok((SELECT count(*) FROM notifications WHERE template='conversa-atencao' AND entity_id=tst.eu('s1')::text)=1, 'um aviso por hora');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('b'))::text, true);
SELECT tst.ok((SELECT count(*) FROM guest_sessions WHERE id=tst.eu('s1'))+(SELECT count(*) FROM guest_messages WHERE session_id=tst.eu('s1'))=0, 'B nao ve a conversa de A');
SELECT tst.erro(format('SELECT conversa_assumir(%L,true)', tst.eu('s1')), '42501', 'B nao assume conversa de A');
SELECT tst.erro('SELECT count(*) FROM whatsapp_contatos', '42501', 'anfitriao nao le telefones do roteamento');
SELECT tst.erro('SELECT whatsapp_receber(''z'',''5521900000001'',''oi'')', '42501', 'usuario nao simula mensagem recebida');
SELECT tst.erro(format('SELECT assistente_contexto(%L)', tst.eu('s1')), '42501', 'usuario nao le o contexto da IA');
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('cl'))::text, true);
SELECT tst.ok((SELECT count(*) FROM guest_sessions WHERE canal='whatsapp')=0, 'diarista nao ve conversas');
SELECT set_config('request.jwt.claims', json_build_object('sub', tst.eu('a'))::text, true);
SELECT conversa_assumir(tst.eu('s1'), true);
RESET ROLE;
SELECT tst.ok(assistente_preparar(tst.eu('s1'),'atrasada') IS NULL, 'assumida: IA nao atropela o anfitriao');
SELECT tst.ok(tst.rx('m10','5521900000001','oi')->>'acao'='humano', 'assumida: mensagem vai para o anfitriao');
SELECT tst.ok(conversa_preparar(tst.eu('s1'),tst.eu('b'),gen_random_uuid(),'x')->>'erro'='nao_encontrada', 'B nao responde hospede de A');
INSERT INTO tst.t VALUES ('m', gen_random_uuid());
SELECT tst.ok(conversa_preparar(tst.eu('s1'),tst.eu('a'),tst.eu('m'),'ola')->>'phone'='5521900000001', 'A responde');
SELECT tst.ok(conversa_preparar(tst.eu('s1'),tst.eu('a'),tst.eu('m'),'ola')->>'erro'='repetida', 'clique repetido nao envia de novo');
SELECT conversa_enviada(tst.eu('m'),'wamid1'); SELECT whatsapp_status('wamid1','read'); SELECT whatsapp_status('wamid1','delivered');
SELECT tst.ok((SELECT envio_status FROM guest_messages WHERE id=tst.eu('m'))='read', 'status fora de ordem nao volta atras');
SELECT whatsapp_status('wx','failed',131047,'janela','5521900000001');
SELECT tst.ok(NOT EXISTS (SELECT 1 FROM suppressions WHERE address='5521900000001'), 'erro de janela nao bloqueia o numero');
UPDATE guest_sessions SET wa_ultima_entrada_em=now()-interval '25 hours' WHERE id=tst.eu('s1');
SELECT tst.ok(conversa_preparar(tst.eu('s1'),tst.eu('a'),gen_random_uuid(),'x')->>'erro'='janela', 'fora das 24h recusado');
SELECT tst.ok(tst.rx('m11','5521900000001','PARAR')->>'acao'='parou' AND tst.rx('m12','5521900000001','parar')->>'acao'='ignorar', 'parar confirma uma vez so');
SELECT tst.ok(enqueue_notification('whatsapp','guest-welcome-wa','{}',NULL,'5521900000001') IS NULL, 'quem parou nao recebe template');
SELECT tst.ok(tst.rx('m13','5521900000001','socorro')->>'acao'='humano', 'quem parou ainda chega ao anfitriao');
SELECT tst.ok(conversa_preparar(tst.eu('s1'),tst.eu('a'),gen_random_uuid(),'x')->>'erro'='parou', 'anfitriao nao escreve a quem parou');
SELECT tst.ok(tst.rx('m14','5521900000001','voltar')->>'acao'='voltou', 'voltar libera');
UPDATE whatsapp_entradas SET recebido_em=now()-interval '5 minutes' WHERE wa_id='m13';
SELECT tst.ok(whatsapp_pendentes()=1 AND whatsapp_pendentes()=0, 'mensagem esquecida vira aviso, uma vez');
SET LOCAL ROLE anon;
SELECT tst.erro('SELECT count(*) FROM whatsapp_entradas', '42501', 'anon nao le');
RESET ROLE;
ROLLBACK;
