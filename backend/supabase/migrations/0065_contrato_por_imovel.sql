-- =============================================================================
-- 0065 — Contrato (termo do hóspede) por imóvel
-- =============================================================================
-- Hoje há um termo global (term_versions, kind 'cadastro_hospede'). Passa a haver,
-- opcionalmente, um contrato POR IMÓVEL, com rascunho, prévia, publicação,
-- versões e "restaurar padrão". Sem contrato publicado, vale o padrão (global).
--
-- Regras de produto:
--  * O anfitrião edita só as CLÁUSULAS. Identificação dos hóspedes, consentimento
--    de imagem e assinatura são blocos FIXOS (vêm do padrão vigente e ficam
--    congelados dentro de cada versão publicada).
--  * Tela e PDF leem a MESMA versão: a função contrato_efetivo() é a única fonte.
--  * Contrato já assinado nunca muda: assinaturas.term_texto continua guardando
--    a cópia integral do texto; contrato_versao_id só aponta a origem.
--  * Versão publicada é imutável (gatilho). Só pode passar a 'arquivado'.
--  * PT, EN e ES: o contrato próprio é escrito em PT. Para EN/ES não há tradução:
--    devolve o PT com aviso (aviso_idioma = true).
--
-- Volta atrás (sem perder dados do padrão): nenhuma tabela existente perde coluna.
--   ALTER TABLE guest_registrations DROP COLUMN contrato_versao_id; (idem assinaturas)
--   DROP TABLE contratos_imovel_versoes CASCADE;
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.contratos_imovel_versoes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'rascunho'
                CHECK (status IN ('rascunho', 'publicado', 'arquivado')),
  numero        integer,                       -- só existe depois de publicar
  titulo        text NOT NULL CHECK (length(btrim(titulo)) BETWEEN 1 AND 160),
  clausulas     jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Blocos fixos e texto final: congelados na publicação.
  blocos_fixos  jsonb,
  corpo         text,
  origem        text NOT NULL DEFAULT 'editado'
                CHECK (origem IN ('editado', 'padrao', 'copiado')),
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  publicado_em  timestamptz,
  arquivado_em  timestamptz,
  CONSTRAINT contrato_publicado_completo CHECK (
    status = 'rascunho' OR (numero IS NOT NULL AND blocos_fixos IS NOT NULL AND corpo IS NOT NULL AND publicado_em IS NOT NULL)
  ),
  CONSTRAINT contrato_clausulas_array CHECK (jsonb_typeof(clausulas) = 'array')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contrato_um_rascunho
  ON public.contratos_imovel_versoes (property_id) WHERE status = 'rascunho';
CREATE UNIQUE INDEX IF NOT EXISTS uq_contrato_um_publicado
  ON public.contratos_imovel_versoes (property_id) WHERE status = 'publicado';
CREATE UNIQUE INDEX IF NOT EXISTS uq_contrato_numero
  ON public.contratos_imovel_versoes (property_id, numero) WHERE numero IS NOT NULL;

ALTER TABLE public.contratos_imovel_versoes ENABLE ROW LEVEL SECURITY;

-- Só LEITURA direta: toda escrita passa pelas funções abaixo (que validam).
DROP POLICY IF EXISTS contratos_dono_le ON public.contratos_imovel_versoes;
CREATE POLICY contratos_dono_le ON public.contratos_imovel_versoes
  FOR SELECT TO authenticated
  USING (public.is_admin()
         OR EXISTS (SELECT 1 FROM public.properties p
                     WHERE p.id = property_id AND p.owner_id = auth.uid()));
-- Diarista e hóspede (anon): nenhuma policy = nenhum acesso à tabela.
REVOKE ALL ON public.contratos_imovel_versoes FROM anon, authenticated;
GRANT SELECT ON public.contratos_imovel_versoes TO authenticated;
GRANT ALL ON public.contratos_imovel_versoes TO service_role;

ALTER TABLE public.guest_registrations
  ADD COLUMN IF NOT EXISTS contrato_versao_id uuid
  REFERENCES public.contratos_imovel_versoes(id) ON DELETE SET NULL;
ALTER TABLE public.assinaturas
  ADD COLUMN IF NOT EXISTS contrato_versao_id uuid
  REFERENCES public.contratos_imovel_versoes(id) ON DELETE SET NULL;

-- Versão publicada não muda. Só pode ser arquivada.
CREATE OR REPLACE FUNCTION public.tg_contrato_imutavel()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('publicado', 'arquivado') THEN
    IF NEW.status = 'arquivado' AND OLD.status = 'publicado'
       AND NEW.titulo = OLD.titulo AND NEW.clausulas = OLD.clausulas
       AND NEW.blocos_fixos IS NOT DISTINCT FROM OLD.blocos_fixos
       AND NEW.corpo IS NOT DISTINCT FROM OLD.corpo
       AND NEW.numero IS NOT DISTINCT FROM OLD.numero
       AND NEW.property_id = OLD.property_id THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Versao publicada do contrato nao pode ser alterada' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_contrato_imutavel ON public.contratos_imovel_versoes;
CREATE TRIGGER trg_contrato_imutavel
  BEFORE UPDATE ON public.contratos_imovel_versoes
  FOR EACH ROW EXECUTE FUNCTION public.tg_contrato_imutavel();

-- -----------------------------------------------------------------------------
-- Padrão: divide o termo global ativo (PT) em cláusulas editáveis e blocos fixos
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contrato_padrao_partes()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t record; parte text; linhas text[]; tit text; txt text;
  editaveis jsonb := '[]'::jsonb;
  fixos jsonb := '{}'::jsonb;
  chave text;
BEGIN
  SELECT id, title, body INTO t FROM public.term_versions
   WHERE kind = 'cadastro_hospede' AND locale = 'pt' AND active LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Termo padrao indisponivel' USING ERRCODE = 'P0002'; END IF;

  FOR parte IN SELECT regexp_split_to_table(t.body, E'\n\n(?=[0-9]+\\. [^\n]+\n)') LOOP
    linhas := regexp_split_to_array(parte, E'\n');
    IF linhas[1] !~ '^[0-9]+\. ' THEN CONTINUE; END IF;
    tit := regexp_replace(linhas[1], '^[0-9]+\. ', '');
    txt := btrim(array_to_string(linhas[2:array_length(linhas, 1)], E'\n'));
    chave := CASE tit
      WHEN 'IDENTIFICAÇÃO DOS HÓSPEDES' THEN 'identificacao'
      WHEN 'CONFIRMAÇÃO DE IDENTIDADE'  THEN 'imagem'
      WHEN 'ASSINATURA'                 THEN 'assinatura'
      ELSE NULL END;
    IF chave IS NOT NULL THEN
      fixos := fixos || jsonb_build_object(chave, jsonb_build_object('titulo', tit, 'texto', txt));
    ELSE
      editaveis := editaveis || jsonb_build_array(jsonb_build_object('titulo', tit, 'texto', txt));
    END IF;
  END LOOP;

  IF NOT (fixos ? 'identificacao' AND fixos ? 'imagem' AND fixos ? 'assinatura') THEN
    RAISE EXCEPTION 'Termo padrao sem os tres blocos fixos' USING ERRCODE = 'P0001';
  END IF;
  RETURN jsonb_build_object('term_version_id', t.id, 'titulo', t.title,
                            'editaveis', editaveis, 'fixos', fixos);
END $$;

-- Ordem: identificação (fixa) · cláusulas (editáveis) · imagem (fixa) · assinatura (fixa).
CREATE OR REPLACE FUNCTION public.contrato_compor(_titulo text, _clausulas jsonb, _fixos jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  n int := 1; c jsonb; out text;
BEGIN
  out := '1. ' || (_fixos->'identificacao'->>'titulo') || E'\n' || (_fixos->'identificacao'->>'texto');
  FOR c IN SELECT * FROM jsonb_array_elements(_clausulas) LOOP
    n := n + 1;
    out := out || E'\n\n' || n || '. ' || upper(btrim(c->>'titulo')) || E'\n' || btrim(c->>'texto');
  END LOOP;
  out := out || E'\n\n' || (n + 1) || '. ' || (_fixos->'imagem'->>'titulo') || E'\n' || (_fixos->'imagem'->>'texto');
  out := out || E'\n\n' || (n + 2) || '. ' || (_fixos->'assinatura'->>'titulo') || E'\n' || (_fixos->'assinatura'->>'texto');
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.contrato_validar_clausulas(_c jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE x jsonb; total int := 0;
BEGIN
  IF _c IS NULL OR jsonb_typeof(_c) <> 'array' THEN
    RAISE EXCEPTION 'Clausulas invalidas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_c) < 1 OR jsonb_array_length(_c) > 30 THEN
    RAISE EXCEPTION 'O contrato precisa de 1 a 30 clausulas' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(_c) LOOP
    IF jsonb_typeof(x->'titulo') IS DISTINCT FROM 'string' OR jsonb_typeof(x->'texto') IS DISTINCT FROM 'string'
       OR length(btrim(x->>'titulo')) NOT BETWEEN 1 AND 120
       OR length(btrim(x->>'texto')) NOT BETWEEN 1 AND 6000 THEN
      RAISE EXCEPTION 'Cada clausula precisa de titulo (ate 120) e texto (ate 6000)' USING ERRCODE = '22023';
    END IF;
    total := total + length(x->>'texto');
  END LOOP;
  IF total > 40000 THEN
    RAISE EXCEPTION 'Contrato longo demais' USING ERRCODE = '22023';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.contrato_checar_dono(_property_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.properties p
        WHERE p.id = _property_id AND p.owner_id = auth.uid() AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'Imovel nao encontrado' USING ERRCODE = '42501';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Ações do anfitrião
-- -----------------------------------------------------------------------------

-- Estado da tela: padrão, rascunho, publicado e histórico.
CREATE OR REPLACE FUNCTION public.contrato_estado(_property_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d jsonb;
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  d := public.contrato_padrao_partes();
  RETURN jsonb_build_object(
    'padrao', jsonb_build_object('titulo', d->>'titulo', 'clausulas', d->'editaveis', 'fixos', d->'fixos'),
    'rascunho', (SELECT to_jsonb(v) - 'blocos_fixos' - 'corpo' FROM public.contratos_imovel_versoes v
                  WHERE v.property_id = _property_id AND v.status = 'rascunho'),
    'publicado', (SELECT to_jsonb(v) - 'blocos_fixos' FROM public.contratos_imovel_versoes v
                   WHERE v.property_id = _property_id AND v.status = 'publicado'),
    'historico', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'id', v.id, 'numero', v.numero, 'status', v.status, 'origem', v.origem,
                    'publicado_em', v.publicado_em, 'arquivado_em', v.arquivado_em) ORDER BY v.numero DESC)
                  FROM public.contratos_imovel_versoes v
                 WHERE v.property_id = _property_id AND v.status <> 'rascunho'), '[]'::jsonb));
END $$;

-- Salva (ou cria) o rascunho. Sem cláusulas, parte do padrão.
CREATE OR REPLACE FUNCTION public.contrato_rascunho_salvar(
  _property_id uuid, _titulo text DEFAULT NULL, _clausulas jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d jsonb; _id uuid; _cl jsonb; _tit text; _origem text := 'editado';
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  d := public.contrato_padrao_partes();
  IF _clausulas IS NULL THEN
    -- parte do que vale hoje: o publicado, senão o padrão
    SELECT v.clausulas, v.titulo INTO _cl, _tit FROM public.contratos_imovel_versoes v
     WHERE v.property_id = _property_id AND v.status = 'publicado';
    IF _cl IS NULL THEN _cl := d->'editaveis'; _tit := d->>'titulo'; _origem := 'padrao'; END IF;
  ELSE
    _cl := _clausulas;
    _tit := COALESCE(NULLIF(btrim(_titulo), ''), d->>'titulo');
  END IF;
  PERFORM public.contrato_validar_clausulas(_cl);
  IF _titulo IS NOT NULL AND NULLIF(btrim(_titulo), '') IS NOT NULL THEN _tit := btrim(_titulo); END IF;

  INSERT INTO public.contratos_imovel_versoes (property_id, status, titulo, clausulas, origem, criado_por)
  VALUES (_property_id, 'rascunho', _tit, _cl, _origem, auth.uid())
  ON CONFLICT (property_id) WHERE status = 'rascunho'
  DO UPDATE SET titulo = EXCLUDED.titulo, clausulas = EXCLUDED.clausulas,
                origem = CASE WHEN _clausulas IS NULL THEN public.contratos_imovel_versoes.origem ELSE 'editado' END,
                atualizado_em = now()
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.contrato_rascunho_descartar(_property_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  DELETE FROM public.contratos_imovel_versoes WHERE property_id = _property_id AND status = 'rascunho';
END $$;

-- Prévia: texto final do rascunho como o hóspede veria.
CREATE OR REPLACE FUNCTION public.contrato_previa(_property_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v record; d jsonb;
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  SELECT * INTO v FROM public.contratos_imovel_versoes WHERE property_id = _property_id AND status = 'rascunho';
  IF NOT FOUND THEN RAISE EXCEPTION 'Nao ha rascunho' USING ERRCODE = 'P0002'; END IF;
  d := public.contrato_padrao_partes();
  RETURN jsonb_build_object('titulo', v.titulo, 'corpo', public.contrato_compor(v.titulo, v.clausulas, d->'fixos'));
END $$;

-- Publica o rascunho: congela blocos fixos e texto; arquiva a publicada anterior.
CREATE OR REPLACE FUNCTION public.contrato_publicar(_property_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v record; d jsonb; _n int;
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  SELECT * INTO v FROM public.contratos_imovel_versoes
   WHERE property_id = _property_id AND status = 'rascunho' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nao ha rascunho para publicar' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.contrato_validar_clausulas(v.clausulas);
  d := public.contrato_padrao_partes();
  SELECT COALESCE(max(numero), 0) + 1 INTO _n FROM public.contratos_imovel_versoes WHERE property_id = _property_id;

  UPDATE public.contratos_imovel_versoes SET status = 'arquivado', arquivado_em = now()
   WHERE property_id = _property_id AND status = 'publicado';

  UPDATE public.contratos_imovel_versoes
     SET status = 'publicado', numero = _n, publicado_em = now(), atualizado_em = now(),
         blocos_fixos = d->'fixos',
         corpo = public.contrato_compor(v.titulo, v.clausulas, d->'fixos')
   WHERE id = v.id;
  RETURN v.id;
END $$;

-- Restaurar padrão: o imóvel volta a usar o termo global. O histórico fica.
CREATE OR REPLACE FUNCTION public.contrato_restaurar_padrao(_property_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  UPDATE public.contratos_imovel_versoes SET status = 'arquivado', arquivado_em = now()
   WHERE property_id = _property_id AND status = 'publicado';
  DELETE FROM public.contratos_imovel_versoes WHERE property_id = _property_id AND status = 'rascunho';
END $$;

-- Reaproveita uma versão antiga: vira RASCUNHO (não publica sozinho).
CREATE OR REPLACE FUNCTION public.contrato_versao_para_rascunho(_property_id uuid, _versao_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v record;
BEGIN
  PERFORM public.contrato_checar_dono(_property_id);
  SELECT * INTO v FROM public.contratos_imovel_versoes
   WHERE id = _versao_id AND property_id = _property_id AND status <> 'rascunho';
  IF NOT FOUND THEN RAISE EXCEPTION 'Versao nao encontrada' USING ERRCODE = '42501'; END IF;
  RETURN public.contrato_rascunho_salvar(_property_id, v.titulo, v.clausulas);
END $$;

-- Duplicar imóvel: copia o contrato publicado (e o rascunho).
CREATE OR REPLACE FUNCTION public.contrato_copiar(_origem uuid, _destino uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.contratos_imovel_versoes
    (property_id, status, numero, titulo, clausulas, blocos_fixos, corpo, origem, criado_por, publicado_em)
  SELECT _destino, 'publicado', 1, v.titulo, v.clausulas, v.blocos_fixos, v.corpo, 'copiado', v.criado_por, now()
    FROM public.contratos_imovel_versoes v WHERE v.property_id = _origem AND v.status = 'publicado';
  INSERT INTO public.contratos_imovel_versoes (property_id, status, titulo, clausulas, origem, criado_por)
  SELECT _destino, 'rascunho', v.titulo, v.clausulas, 'copiado', v.criado_por
    FROM public.contratos_imovel_versoes v WHERE v.property_id = _origem AND v.status = 'rascunho';
END $$;

-- -----------------------------------------------------------------------------
-- Leitura única de "qual contrato vale": usada pela tela do hóspede E pelo PDF
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contrato_efetivo(_property_id uuid, _locale text DEFAULT 'pt')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; t record; _loc text := CASE WHEN _locale IN ('pt','en','es') THEN _locale ELSE 'pt' END;
BEGIN
  SELECT * INTO c FROM public.contratos_imovel_versoes
   WHERE property_id = _property_id AND status = 'publicado';
  IF FOUND THEN
    SELECT id INTO t FROM public.term_versions
     WHERE kind = 'cadastro_hospede' AND locale = 'pt' AND active LIMIT 1;
    RETURN jsonb_build_object(
      'origem', 'imovel', 'contrato_versao_id', c.id, 'term_version_id', t.id,
      'titulo', c.titulo, 'corpo', c.corpo, 'locale_usado', 'pt',
      'versao', 'imovel-v' || c.numero, 'aviso_idioma', _loc <> 'pt');
  END IF;

  SELECT id, title, body, locale, version INTO t FROM public.term_versions
   WHERE kind = 'cadastro_hospede' AND locale = _loc AND active LIMIT 1;
  IF NOT FOUND THEN
    SELECT id, title, body, locale, version INTO t FROM public.term_versions
     WHERE kind = 'cadastro_hospede' AND locale = 'pt' AND active LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'origem', 'padrao', 'contrato_versao_id', NULL, 'term_version_id', t.id,
    'titulo', t.title, 'corpo', t.body, 'locale_usado', t.locale,
    'versao', t.version, 'aviso_idioma', t.locale <> _loc);
END $$;

-- Hóspede: acessa pelo token público do link (slug). Devolve só o texto.
CREATE OR REPLACE FUNCTION public.contrato_do_imovel(_slug text, _locale text DEFAULT 'pt')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; r jsonb;
BEGIN
  SELECT id INTO _id FROM public.properties WHERE public_slug = _slug AND archived_at IS NULL;
  IF _id IS NULL THEN RETURN NULL; END IF;
  r := public.contrato_efetivo(_id, _locale);
  RETURN r - 'contrato_versao_id' - 'term_version_id' - 'versao';
END $$;

-- Permissões: só o necessário.
REVOKE ALL ON FUNCTION public.contrato_padrao_partes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_compor(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_validar_clausulas(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_checar_dono(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_copiar(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_efetivo(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contrato_estado(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_rascunho_salvar(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_rascunho_descartar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_previa(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_publicar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_restaurar_padrao(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_versao_para_rascunho(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_do_imovel(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contrato_estado(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_rascunho_salvar(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_rascunho_descartar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_previa(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_publicar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_restaurar_padrao(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_versao_para_rascunho(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_do_imovel(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_efetivo(uuid, text), public.contrato_copiar(uuid, uuid),
  public.contrato_padrao_partes() TO service_role;

-- -----------------------------------------------------------------------------
-- duplicar_imovel passa a copiar o contrato (única mudança: o PERFORM marcado)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.duplicar_imovel(_property_id uuid, _nome text DEFAULT NULL::text, _feed_base text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _orig   public.properties%ROWTYPE;
  _novo   uuid;
  _nome_f text;
  _tok_a  text;
  _tok_b  text;
  _src_a  uuid;
  _src_b  uuid;
  _base   text := COALESCE(NULLIF(btrim(_feed_base), ''), '');
BEGIN
  SELECT * INTO _orig
  FROM public.properties p
  WHERE p.id = _property_id AND p.owner_id = auth.uid() AND p.archived_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Imovel nao encontrado' USING ERRCODE = '42501';
  END IF;

  _nome_f := COALESCE(NULLIF(btrim(_nome), ''),
    _orig.name || ' — anuncio ' ||
    (1 + (SELECT count(*) FROM public.properties p
          WHERE p.owner_id = _orig.owner_id AND p.archived_at IS NULL
            AND (p.name = _orig.name OR p.name LIKE _orig.name || ' — anuncio %')))::text);

  INSERT INTO public.properties (
    owner_id, cleaner_id, name, property_type, address, street_number, apt_number,
    block, neighborhood, city, state, zip_code, condo_name, condo_email, condo_notify,
    checkin_time, checkout_time, turnover_price, self_clean, ai_config, ai_prompt,
    ai_enabled, supplies_enabled, supplies_monthly_price, supplies_items, supplies_notes,
    em_condominio, parent_property_id
  )
  SELECT
    _orig.owner_id, _orig.cleaner_id, _nome_f, _orig.property_type, _orig.address,
    _orig.street_number, _orig.apt_number, _orig.block, _orig.neighborhood, _orig.city,
    _orig.state, _orig.zip_code, _orig.condo_name, _orig.condo_email, _orig.condo_notify,
    _orig.checkin_time, _orig.checkout_time, _orig.turnover_price, _orig.self_clean,
    _orig.ai_config, _orig.ai_prompt, _orig.ai_enabled, _orig.supplies_enabled,
    _orig.supplies_monthly_price, _orig.supplies_items, _orig.supplies_notes,
    _orig.em_condominio,
    COALESCE(_orig.parent_property_id, _orig.id)
  RETURNING id INTO _novo;

  -- >>> 0065: o contrato do imovel acompanha a copia (unica mudanca nesta funcao)
  PERFORM public.contrato_copiar(_orig.id, _novo);

  IF _base = '' THEN
    RETURN jsonb_build_object(
      'id', _novo, 'nome', _nome_f, 'cruzado', false,
      'aviso', 'Imovel duplicado, mas os calendarios nao foram cruzados.');
  END IF;

  _tok_a := public.generate_token(32);
  _tok_b := public.generate_token(32);

  UPDATE public.properties
     SET ical_feed_token_hash = public.hash_token(_tok_a), ical_feed_rotated_at = now()
   WHERE id = _orig.id;

  UPDATE public.properties
     SET ical_feed_token_hash = public.hash_token(_tok_b), ical_feed_rotated_at = now()
   WHERE id = _novo;

  INSERT INTO public.property_ical_sources (property_id, provider, url, label, active)
  VALUES (_orig.id, 'other', _base || '?pendente=' || _novo::text,
          'Bloqueio automatico — ' || _nome_f, true)
  RETURNING id INTO _src_a;

  INSERT INTO public.property_ical_sources (property_id, provider, url, label, active)
  VALUES (_novo, 'other', _base || '?pendente=' || _orig.id::text,
          'Bloqueio automatico — ' || _orig.name, true)
  RETURNING id INTO _src_b;

  UPDATE public.property_ical_sources
     SET url = _base || '?t=' || _tok_b || '&exceto=' || _src_b::text
   WHERE id = _src_a;

  UPDATE public.property_ical_sources
     SET url = _base || '?t=' || _tok_a || '&exceto=' || _src_a::text
   WHERE id = _src_b;

  RETURN jsonb_build_object(
    'id', _novo,
    'nome', _nome_f,
    'cruzado', true,
    'slug', (SELECT p.public_slug FROM public.properties p WHERE p.id = _novo),
    'feed_token', _tok_b,
    'origem_token_rotacionado', true
  );
END;
$function$;
