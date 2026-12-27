-- =============================================================================
-- 0069 — Frigobar por unidade física
-- =============================================================================
--  * Itens e estoque são da UNIDADE (unidade_fisica): cópias do anúncio dividem o mesmo.
--  * O estoque só muda por movimentação (entrada, consumo, ajuste), que não se edita.
--  * A diarista conta na limpeza; o anfitrião confirma o consumo. Nada é cobrado.
--  * O contrato ganha a lista (quantidade e preço) dentro do MESMO texto que a tela
--    mostra e o PDF grava: contrato_efetivo().
-- Volta atrás: reaplicar contrato_efetivo e contrato_do_imovel da 0065 e então
--   DROP TABLE frigobar_conferencia_itens, frigobar_movimentos, frigobar_conferencias, frigobar_itens CASCADE;
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.frigobar_itens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unidade_id     uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  nome           text NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 80),
  preco          numeric(10,2) NOT NULL CHECK (preco >= 0),
  quantidade     integer NOT NULL DEFAULT 0,
  estoque_minimo integer NOT NULL DEFAULT 0 CHECK (estoque_minimo BETWEEN 0 AND 999),
  arquivado_em   timestamptz,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT frigobar_estoque_nao_negativo CHECK (quantidade >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_frigobar_nome
  ON public.frigobar_itens (unidade_id, lower(btrim(nome))) WHERE arquivado_em IS NULL;

CREATE TABLE IF NOT EXISTS public.frigobar_conferencias (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unidade_id       uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  cleaning_task_id uuid UNIQUE REFERENCES public.cleaning_tasks(id) ON DELETE SET NULL,
  checkout_date    date NOT NULL,
  contado_por      uuid,
  contado_em       timestamptz NOT NULL DEFAULT now(),
  confirmado_em    timestamptz,
  confirmado_por   uuid
);
CREATE INDEX IF NOT EXISTS idx_frigobar_conf ON public.frigobar_conferencias (unidade_id, contado_em DESC);

CREATE TABLE IF NOT EXISTS public.frigobar_conferencia_itens (
  conferencia_id uuid NOT NULL REFERENCES public.frigobar_conferencias(id) ON DELETE CASCADE,
  item_id        uuid NOT NULL REFERENCES public.frigobar_itens(id) ON DELETE CASCADE,
  nome           text NOT NULL,
  preco          numeric(10,2) NOT NULL,
  esperado       integer NOT NULL,
  contado        integer NOT NULL CHECK (contado BETWEEN 0 AND 999),
  consumo        integer CHECK (consumo >= 0),
  PRIMARY KEY (conferencia_id, item_id)
);

CREATE TABLE IF NOT EXISTS public.frigobar_movimentos (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id        uuid NOT NULL REFERENCES public.frigobar_itens(id) ON DELETE CASCADE,
  unidade_id     uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  tipo           text NOT NULL CHECK (tipo IN ('entrada', 'consumo', 'ajuste')),
  delta          integer NOT NULL CHECK (delta <> 0),
  preco_unitario numeric(10,2) NOT NULL,
  conferencia_id uuid REFERENCES public.frigobar_conferencias(id) ON DELETE SET NULL,
  observacao     text CHECK (length(observacao) <= 300),
  criado_por     uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT frigobar_sinal CHECK ((tipo = 'entrada' AND delta > 0) OR (tipo = 'consumo' AND delta < 0) OR tipo = 'ajuste')
);
CREATE INDEX IF NOT EXISTS idx_frigobar_mov ON public.frigobar_movimentos (unidade_id, criado_em DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['frigobar_itens','frigobar_conferencias','frigobar_movimentos'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_dono_le', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = unidade_id AND p.owner_id = auth.uid()))', t || '_dono_le', t);
  END LOOP;
END $$;
ALTER TABLE public.frigobar_conferencia_itens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS frigobar_conferencia_itens_dono_le ON public.frigobar_conferencia_itens;
CREATE POLICY frigobar_conferencia_itens_dono_le ON public.frigobar_conferencia_itens FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.frigobar_conferencias c JOIN public.properties p ON p.id = c.unidade_id
                  WHERE c.id = conferencia_id AND p.owner_id = auth.uid()));
REVOKE ALL ON public.frigobar_itens, public.frigobar_conferencias, public.frigobar_conferencia_itens, public.frigobar_movimentos FROM anon, authenticated;
GRANT SELECT ON public.frigobar_itens, public.frigobar_conferencias, public.frigobar_conferencia_itens, public.frigobar_movimentos TO authenticated;
GRANT ALL ON public.frigobar_itens, public.frigobar_conferencias, public.frigobar_conferencia_itens, public.frigobar_movimentos TO service_role;

-- Unidade do anúncio, só se for do usuário logado.
CREATE OR REPLACE FUNCTION public.frigobar_unidade_do_dono(_property_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid;
BEGIN
  SELECT q.id INTO u FROM public.properties p JOIN public.properties q ON q.id = COALESCE(p.parent_property_id, p.id)
   WHERE p.id = _property_id AND p.owner_id = auth.uid() AND q.owner_id = auth.uid();
  IF u IS NULL THEN RAISE EXCEPTION 'Imovel nao encontrado' USING ERRCODE = '42501'; END IF;
  RETURN u;
END $$;

-- Único caminho que muda estoque.
CREATE OR REPLACE FUNCTION public.frigobar_lancar(_item uuid, _tipo text, _delta int, _obs text, _conf uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i record;
BEGIN
  IF _delta = 0 THEN RETURN; END IF;
  UPDATE public.frigobar_itens SET quantidade = quantidade + _delta WHERE id = _item RETURNING * INTO i;
  INSERT INTO public.frigobar_movimentos (item_id, unidade_id, tipo, delta, preco_unitario, conferencia_id, observacao, criado_por)
  VALUES (_item, i.unidade_id, _tipo, _delta, i.preco, _conf, NULLIF(btrim(_obs), ''), auth.uid());
END $$;

-- Tela do anfitrião em uma leitura.
CREATE OR REPLACE FUNCTION public.frigobar_estado(_property_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := public.frigobar_unidade_do_dono(_property_id);
BEGIN
  RETURN jsonb_build_object(
    'itens', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.nome) FROM public.frigobar_itens i
                        WHERE i.unidade_id = u AND i.arquivado_em IS NULL), '[]'),
    'pendentes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'checkout_date', c.checkout_date, 'contado_em', c.contado_em,
        'itens', (SELECT jsonb_agg(to_jsonb(ci) - 'conferencia_id' ORDER BY ci.nome) FROM public.frigobar_conferencia_itens ci WHERE ci.conferencia_id = c.id))
        ORDER BY c.contado_em) FROM public.frigobar_conferencias c WHERE c.unidade_id = u AND c.confirmado_em IS NULL), '[]'),
    'movimentos', COALESCE((SELECT jsonb_agg(m) FROM (
        SELECT x.id, i.nome, x.tipo, x.delta, x.preco_unitario, x.observacao, x.criado_em
          FROM public.frigobar_movimentos x JOIN public.frigobar_itens i ON i.id = x.item_id
         WHERE x.unidade_id = u ORDER BY x.id DESC LIMIT 30) m), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.frigobar_item_salvar(
  _property_id uuid, _id uuid, _nome text, _preco numeric, _minimo int, _quantidade int DEFAULT 0)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := public.frigobar_unidade_do_dono(_property_id); r uuid;
BEGIN
  IF _id IS NULL THEN
    IF _quantidade NOT BETWEEN 0 AND 999 THEN RAISE EXCEPTION 'Quantidade invalida' USING ERRCODE = '22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('frigobar:' || u::text, 0));
    IF (SELECT count(*) FROM public.frigobar_itens WHERE unidade_id = u AND arquivado_em IS NULL) >= 60 THEN
      RAISE EXCEPTION 'No maximo 60 itens' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.frigobar_itens (unidade_id, nome, preco, estoque_minimo) VALUES (u, btrim(_nome), _preco, _minimo) RETURNING id INTO r;
    PERFORM public.frigobar_lancar(r, 'entrada', _quantidade, 'Estoque inicial', NULL);
  ELSE
    UPDATE public.frigobar_itens SET nome = btrim(_nome), preco = _preco, estoque_minimo = _minimo
     WHERE id = _id AND unidade_id = u AND arquivado_em IS NULL RETURNING id INTO r;
    IF r IS NULL THEN RAISE EXCEPTION 'Item nao encontrado' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.frigobar_item_arquivar(_property_id uuid, _id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := public.frigobar_unidade_do_dono(_property_id);
BEGIN
  UPDATE public.frigobar_itens SET arquivado_em = now() WHERE id = _id AND unidade_id = u AND arquivado_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item nao encontrado' USING ERRCODE = '42501'; END IF;
END $$;

-- entrada/consumo: _quantidade unidades. ajuste: _quantidade é o estoque REAL contado.
CREATE OR REPLACE FUNCTION public.frigobar_movimentar(_property_id uuid, _id uuid, _tipo text, _quantidade int, _obs text DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := public.frigobar_unidade_do_dono(_property_id); i record;
BEGIN
  SELECT * INTO i FROM public.frigobar_itens WHERE id = _id AND unidade_id = u AND arquivado_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item nao encontrado' USING ERRCODE = '42501'; END IF;
  IF _quantidade IS NULL OR _quantidade NOT BETWEEN 0 AND 999 OR (_tipo <> 'ajuste' AND _quantidade = 0) THEN
    RAISE EXCEPTION 'Quantidade invalida' USING ERRCODE = '22023';
  END IF;
  PERFORM public.frigobar_lancar(_id, _tipo,
    CASE _tipo WHEN 'entrada' THEN _quantidade WHEN 'consumo' THEN -_quantidade WHEN 'ajuste' THEN _quantidade - i.quantidade END, _obs, NULL);
  RETURN (SELECT quantidade FROM public.frigobar_itens WHERE id = _id);
END $$;

-- Diarista: o que contar. Sem preço e sem o estoque esperado (contagem às cegas).
CREATE OR REPLACE FUNCTION public.frigobar_da_limpeza(_task uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; c record;
BEGIN
  SELECT ct.id, public.unidade_fisica(ct.property_id) AS u INTO t FROM public.cleaning_tasks ct
   WHERE ct.id = _task AND ct.cleaner_id = auth.uid() AND ct.status <> 'cancelled';
  IF NOT FOUND THEN RAISE EXCEPTION 'Limpeza nao encontrada' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.frigobar_conferencias WHERE cleaning_task_id = _task;
  RETURN jsonb_build_object('enviada', c.id IS NOT NULL, 'confirmada', c.confirmado_em IS NOT NULL,
    'itens', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'nome', i.nome,
        'contado', (SELECT ci.contado FROM public.frigobar_conferencia_itens ci WHERE ci.conferencia_id = c.id AND ci.item_id = i.id)) ORDER BY i.nome)
      FROM public.frigobar_itens i WHERE i.unidade_id = t.u AND i.arquivado_em IS NULL), '[]'));
END $$;

-- Diarista envia (ou corrige, enquanto o anfitrião não confirmou). _contagem: {"<item>": n}
CREATE OR REPLACE FUNCTION public.frigobar_conferir(_task uuid, _contagem jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; c record; dono record;
BEGIN
  SELECT ct.*, public.unidade_fisica(ct.property_id) AS u INTO t FROM public.cleaning_tasks ct
   WHERE ct.id = _task AND ct.cleaner_id = auth.uid() AND ct.status <> 'cancelled' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Limpeza nao encontrada' USING ERRCODE = '42501'; END IF;
  IF t.checkout_date > public.app_today() THEN RAISE EXCEPTION 'A limpeza ainda nao chegou' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.frigobar_itens WHERE unidade_id = t.u AND arquivado_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sem frigobar' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.frigobar_itens i WHERE i.unidade_id = t.u AND i.arquivado_em IS NULL
              AND COALESCE(_contagem->>i.id::text, '') !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'Conte todos os itens' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.frigobar_conferencias (unidade_id, cleaning_task_id, checkout_date, contado_por)
  VALUES (t.u, _task, t.checkout_date, auth.uid())
  ON CONFLICT (cleaning_task_id) DO UPDATE SET contado_em = now(), contado_por = auth.uid()
   WHERE public.frigobar_conferencias.confirmado_em IS NULL RETURNING * INTO c;
  IF c.id IS NULL THEN RAISE EXCEPTION 'O anfitriao ja confirmou' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.frigobar_conferencia_itens WHERE conferencia_id = c.id;
  INSERT INTO public.frigobar_conferencia_itens (conferencia_id, item_id, nome, preco, esperado, contado)
  SELECT c.id, i.id, i.nome, i.preco, i.quantidade, (_contagem->>i.id::text)::int
    FROM public.frigobar_itens i WHERE i.unidade_id = t.u AND i.arquivado_em IS NULL;

  IF EXISTS (SELECT 1 FROM public.frigobar_conferencia_itens WHERE conferencia_id = c.id AND contado < esperado) THEN
    SELECT p.owner_id, p.name, pr.email INTO dono FROM public.properties p JOIN public.profiles pr ON pr.user_id = p.owner_id WHERE p.id = t.property_id;
    PERFORM public.enqueue_notification('email', 'frigobar-conferido',
      jsonb_build_object('property_name', dono.name, 'checkout_date', t.checkout_date,
        'itens', (SELECT jsonb_agg(jsonb_build_object('nome', nome, 'faltam', esperado - contado) ORDER BY nome)
                    FROM public.frigobar_conferencia_itens WHERE conferencia_id = c.id AND contado < esperado)),
      dono.email, NULL, dono.owner_id, 'frigobar:' || c.id::text, 'pt', 'frigobar_conferencias', c.id::text);
  END IF;
END $$;

-- Anfitrião confirma quanto foi CONSUMO; o resto da diferença vira ajuste, e o estoque fica igual ao contado.
CREATE OR REPLACE FUNCTION public.frigobar_confirmar(_id uuid, _consumo jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; i record; n int;
BEGIN
  SELECT x.* INTO c FROM public.frigobar_conferencias x JOIN public.properties p ON p.id = x.unidade_id
   WHERE x.id = _id AND p.owner_id = auth.uid() FOR UPDATE OF x;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conferencia nao encontrada' USING ERRCODE = '42501'; END IF;
  IF c.confirmado_em IS NOT NULL THEN RAISE EXCEPTION 'Ja confirmada' USING ERRCODE = '22023'; END IF;
  FOR i IN SELECT * FROM public.frigobar_conferencia_itens WHERE conferencia_id = _id ORDER BY item_id LOOP
    IF COALESCE(_consumo->>i.item_id::text, '') !~ '^[0-9]{1,3}$' THEN RAISE EXCEPTION 'Informe o consumo de todos' USING ERRCODE = '22023'; END IF;
    n := (_consumo->>i.item_id::text)::int;
    IF n > GREATEST(i.esperado - i.contado, 0) THEN RAISE EXCEPTION 'Consumo maior que a falta' USING ERRCODE = '22023'; END IF;
    PERFORM public.frigobar_lancar(i.item_id, 'consumo', -n, NULL, _id);
    PERFORM public.frigobar_lancar(i.item_id, 'ajuste', i.contado - i.esperado + n, 'Diferença na conferência', _id);
    UPDATE public.frigobar_conferencia_itens SET consumo = n WHERE conferencia_id = _id AND item_id = i.item_id;
  END LOOP;
  UPDATE public.frigobar_conferencias SET confirmado_em = now(), confirmado_por = auth.uid() WHERE id = _id;
END $$;

-- -----------------------------------------------------------------------------
-- Contrato: o anexo entra no texto único que a tela lê e o PDF grava
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.frigobar_anexo(_property_id uuid, _locale text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT E'\n\n' || CASE _locale
      WHEN 'en' THEN E'ANNEX - MINIBAR\nItems in the minibar and unit price on the date of signature:'
      WHEN 'es' THEN E'ANEXO - MINIBAR\nArtículos del minibar y precio unitario en la fecha de la firma:'
      ELSE E'ANEXO - FRIGOBAR\nItens do frigobar e preço por unidade na data da assinatura:' END
    || E'\n' || string_agg('- ' || i.quantidade || ' x ' || i.nome || ': R$ ' || replace(to_char(i.preco, 'FM999999990.00'), '.', ','), E'\n' ORDER BY i.nome)
    FROM public.frigobar_itens i
   WHERE i.unidade_id = (SELECT COALESCE(parent_property_id, id) FROM public.properties WHERE id = _property_id)
     AND i.arquivado_em IS NULL AND i.quantidade > 0
  HAVING count(*) > 0
$$;

-- A função da 0065 vira a base; a de sempre passa a somar o anexo e a impressão digital do texto.
DO $$ DECLARE d text; BEGIN
  IF to_regprocedure('public.contrato_efetivo_base(uuid,text)') IS NULL THEN
    d := pg_get_functiondef('public.contrato_efetivo(uuid,text)'::regprocedure);
    EXECUTE replace(d, 'FUNCTION public.contrato_efetivo(', 'FUNCTION public.contrato_efetivo_base(');
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.contrato_efetivo(_property_id uuid, _locale text DEFAULT 'pt')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb := public.contrato_efetivo_base(_property_id, _locale); corpo text;
BEGIN
  IF r IS NULL THEN RETURN NULL; END IF;
  corpo := (r->>'corpo') || COALESCE(public.frigobar_anexo(_property_id, r->>'locale_usado'), '');
  RETURN r || jsonb_build_object('corpo', corpo, 'hash', md5(corpo));
END $$;

REVOKE ALL ON FUNCTION public.frigobar_unidade_do_dono(uuid), public.frigobar_lancar(uuid, text, int, text, uuid),
  public.frigobar_anexo(uuid, text), public.contrato_efetivo_base(uuid, text), public.contrato_efetivo(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_efetivo(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.frigobar_estado(uuid), public.frigobar_item_salvar(uuid, uuid, text, numeric, int, int),
  public.frigobar_item_arquivar(uuid, uuid), public.frigobar_movimentar(uuid, uuid, text, int, text),
  public.frigobar_da_limpeza(uuid), public.frigobar_conferir(uuid, jsonb), public.frigobar_confirmar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.frigobar_estado(uuid), public.frigobar_item_salvar(uuid, uuid, text, numeric, int, int),
  public.frigobar_item_arquivar(uuid, uuid), public.frigobar_movimentar(uuid, uuid, text, int, text),
  public.frigobar_da_limpeza(uuid), public.frigobar_conferir(uuid, jsonb), public.frigobar_confirmar(uuid, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
