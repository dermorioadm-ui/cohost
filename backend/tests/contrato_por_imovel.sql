-- Teste (rodar numa COPIA do banco, nunca em producao):
--   docker exec -i <container-copia> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < contrato_por_imovel.sql
-- Tudo dentro de uma transacao que termina em ROLLBACK (schema tst some junto).
BEGIN;
CREATE SCHEMA tst;
GRANT USAGE ON SCHEMA tst TO authenticated, anon;
CREATE TABLE tst._t (k text, v text);
GRANT ALL ON tst._t TO authenticated, anon;

DO $$
DECLARE a uuid; b uuid; pa uuid; pb uuid; pa2 uuid; cl uuid; slug text;
BEGIN
  SELECT owner_id INTO a FROM properties GROUP BY owner_id ORDER BY count(*) DESC LIMIT 1;
  SELECT owner_id INTO b FROM properties WHERE owner_id <> a LIMIT 1;
  SELECT id INTO pa FROM properties WHERE owner_id = a ORDER BY created_at LIMIT 1;
  SELECT id INTO pa2 FROM properties WHERE owner_id = a AND id <> pa LIMIT 1;
  SELECT id, public_slug INTO pb, slug FROM properties WHERE owner_id = b LIMIT 1;
  SELECT cleaner_id INTO cl FROM properties WHERE cleaner_id IS NOT NULL LIMIT 1;
  INSERT INTO tst._t VALUES ('a',a::text),('b',b::text),('pa',pa::text),('pa2',pa2::text),('pb',pb::text),('slugb',slug),('cl',cl::text);
END $$;

CREATE FUNCTION tst.eu(_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM tst._t WHERE k=_k $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tst TO authenticated, anon;
CREATE FUNCTION tst.ok(_cond boolean, _msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT COALESCE(_cond,false) THEN RAISE EXCEPTION 'FALHOU: %', _msg; END IF; RAISE NOTICE 'ok: %', _msg; END $$;

-- 1) Sem contrato proprio vale o padrao (e a tela do hospede recebe o mesmo texto)
DO $$ DECLARE r jsonb; padrao text; BEGIN
  SELECT body INTO padrao FROM term_versions WHERE kind='cadastro_hospede' AND locale='pt' AND active;
  r := public.contrato_efetivo(tst.eu('pa')::uuid, 'pt');
  PERFORM tst.ok(r->>'origem' = 'padrao' AND r->>'corpo' = padrao, 'sem contrato proprio: vale o padrao');
END $$;

-- 2) Anfitriao A cria rascunho, edita, publica
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT v FROM tst._t WHERE k='a'), 'role','authenticated')::text, true);
DO $$ DECLARE d uuid; est jsonb; pv jsonb; pub uuid; pa uuid := tst.eu('pa')::uuid; BEGIN
  d := public.contrato_rascunho_salvar(pa);                       -- parte do padrao
  est := public.contrato_estado(pa);
  PERFORM tst.ok(jsonb_array_length(est->'rascunho'->'clausulas') = 8, 'rascunho nasce com as 8 clausulas editaveis do padrao');
  PERFORM tst.ok(est->'padrao'->'fixos' ? 'identificacao' AND est->'padrao'->'fixos' ? 'imagem' AND est->'padrao'->'fixos' ? 'assinatura', 'tres blocos fixos existem');
  PERFORM public.contrato_rascunho_salvar(pa, 'Contrato do 609', jsonb_build_array(
    jsonb_build_object('titulo','Silencio','texto','Silencio apos as 22h.'),
    jsonb_build_object('titulo','Animais','texto','Nao sao permitidos animais.')));
  pv := public.contrato_previa(pa);
  PERFORM tst.ok(pv->>'corpo' LIKE '1. IDENTIFICAÇÃO DOS HÓSPEDES%' AND pv->>'corpo' LIKE '%2. SILENCIO%3. ANIMAIS%4. CONFIRMAÇÃO DE IDENTIDADE%5. ASSINATURA%', 'previa: fixo, clausulas renumeradas, imagem e assinatura fixos');
  -- antes de publicar o hospede ainda ve o padrao
  PERFORM tst.ok(public.contrato_do_imovel((SELECT public_slug FROM properties WHERE id=pa), 'pt')->>'origem' = 'padrao', 'rascunho nao vaza para o hospede');
  pub := public.contrato_publicar(pa);
  PERFORM tst.ok(public.contrato_do_imovel((SELECT public_slug FROM properties WHERE id=pa), 'pt')->>'origem' = 'imovel', 'publicado vale para o hospede');
  INSERT INTO tst._t VALUES ('v1', pub::text);
END $$;

-- 3) Versao publicada nao muda (nem pelo dono, mesmo tentando direto)
DO $$ BEGIN
  BEGIN UPDATE contratos_imovel_versoes SET corpo = 'adulterado' WHERE id = tst.eu('v1')::uuid;
        RAISE EXCEPTION 'FALHOU: alterou versao publicada';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: versao publicada imutavel (sem UPDATE direto)'; END;
END $$;

-- 4) Segunda versao: arquiva a primeira; EN/ES mostram PT com aviso
DO $$ DECLARE pa uuid := tst.eu('pa')::uuid; r jsonb; BEGIN
  PERFORM public.contrato_versao_para_rascunho(pa, tst.eu('v1')::uuid);
  PERFORM public.contrato_rascunho_salvar(pa, 'Contrato do 609 v2', jsonb_build_array(jsonb_build_object('titulo','Silencio','texto','Silencio apos as 21h.')));
  PERFORM public.contrato_publicar(pa);
  PERFORM tst.ok((SELECT count(*) FROM contratos_imovel_versoes WHERE property_id=pa AND status='publicado') = 1
                 AND (SELECT count(*) FROM contratos_imovel_versoes WHERE property_id=pa AND status='arquivado') = 1, 'uma publicada, anterior arquivada');
  r := public.contrato_do_imovel((SELECT public_slug FROM properties WHERE id=pa), 'en');
  PERFORM tst.ok(r->>'locale_usado' = 'pt' AND (r->>'aviso_idioma')::boolean, 'EN sem traducao: mostra PT com aviso');
END $$;

-- 5) Anfitriao A nao mexe no imovel de B, nem le o contrato de B
DO $$ BEGIN
  BEGIN PERFORM public.contrato_rascunho_salvar(tst.eu('pb')::uuid); RAISE EXCEPTION 'FALHOU: A mexeu no imovel de B';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: A nao cria rascunho no imovel de B'; END;
  BEGIN PERFORM public.contrato_publicar(tst.eu('pb')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: A nao publica no imovel de B'; END;
  BEGIN PERFORM public.contrato_estado(tst.eu('pb')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: A nao le o estado do contrato de B'; END;
END $$;

-- 6) Validacao de conteudo
DO $$ BEGIN
  BEGIN PERFORM public.contrato_rascunho_salvar(tst.eu('pa')::uuid,'x','[]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: rejeita contrato sem clausulas'; END;
  BEGIN PERFORM public.contrato_rascunho_salvar(tst.eu('pa')::uuid,'x','[{"titulo":"","texto":"a"}]'::jsonb); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: rejeita clausula sem titulo'; END;
END $$;

-- 7) Duplicar copia o contrato
DO $$ DECLARE r jsonb; novo uuid; BEGIN
  r := public.duplicar_imovel(tst.eu('pa')::uuid, 'Copia teste', NULL);
  novo := (r->>'id')::uuid;
  PERFORM tst.ok((SELECT corpo FROM contratos_imovel_versoes WHERE property_id=novo AND status='publicado')
                   = (SELECT corpo FROM contratos_imovel_versoes WHERE property_id=tst.eu('pa')::uuid AND status='publicado'), 'duplicar imovel copia o contrato publicado');
END $$;

-- 8) Anfitriao B nao enxerga nada de A nas tabelas
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT v FROM tst._t WHERE k='b'), 'role','authenticated')::text, true);
DO $$ BEGIN
  PERFORM tst.ok((SELECT count(*) FROM contratos_imovel_versoes) = 0, 'B nao ve versoes de contrato de A (RLS)');
  BEGIN PERFORM public.contrato_restaurar_padrao(tst.eu('pa')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: B nao restaura padrao de A'; END;
END $$;

-- 9) Diarista nao le contratos nem properties
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT v FROM tst._t WHERE k='cl'), 'role','authenticated')::text, true);
DO $$ BEGIN
  PERFORM tst.ok((SELECT count(*) FROM contratos_imovel_versoes) = 0, 'diarista nao le contratos');
  PERFORM tst.ok((SELECT count(*) FROM properties) = 0, 'diarista nao le properties');
  BEGIN PERFORM public.contrato_estado(tst.eu('pa')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: diarista nao chama contrato_estado'; END;
END $$;

-- 10) Hospede (anon): so o texto, so pelo slug; nada de tabela nem de funcoes do dono
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM tst.ok(public.contrato_do_imovel((SELECT v FROM tst._t WHERE k='slugb'), 'pt')->>'origem' = 'padrao', 'hospede le pelo slug');
  PERFORM tst.ok(public.contrato_do_imovel('slug-inexistente', 'pt') IS NULL, 'slug invalido: nada');
  PERFORM tst.ok((public.contrato_do_imovel((SELECT v FROM tst._t WHERE k='slugb'), 'pt')) ? 'contrato_versao_id' = false, 'hospede nao recebe ids internos');
  BEGIN PERFORM count(*) FROM contratos_imovel_versoes; RAISE EXCEPTION 'FALHOU: anon leu a tabela';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao le a tabela'; END;
  BEGIN PERFORM public.contrato_publicar(tst.eu('pa')::uuid); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao publica'; END;
  BEGIN PERFORM public.contrato_efetivo(tst.eu('pa')::uuid,'pt'); RAISE EXCEPTION 'FALHOU';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon nao chama contrato_efetivo por id'; END;
END $$;
RESET ROLE;
ROLLBACK;
