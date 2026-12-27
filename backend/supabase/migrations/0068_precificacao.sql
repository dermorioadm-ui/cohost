-- =============================================================================
-- 0068 — Precificação: concorrentes, faixa de preço e sugestões por data
-- =============================================================================
--  * Até 5 links de concorrentes por imóvel (limite no banco, com trava).
--  * O link é só guardado: nada aqui (nem no servidor) acessa o endereço.
--  * Sugestão entra só pelo servidor (futuro agente, service_role). O anfitrião
--    aprova, edita ou recusa. Aprovar NÃO altera o Airbnb nem outro canal.
-- Volta atrás: DROP TABLE precos_sugestoes, precos_concorrentes, precos_config CASCADE;
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.precos_config (
  property_id   uuid PRIMARY KEY REFERENCES public.properties(id) ON DELETE CASCADE,
  preco_min     numeric(10,2) NOT NULL CHECK (preco_min > 0),
  preco_max     numeric(10,2) NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT precos_faixa CHECK (preco_max >= preco_min)
);

-- https, domínio conhecido e barra logo depois do host: recusa airbnb.com.golpe.com e airbnb.com@golpe.com
CREATE OR REPLACE FUNCTION public.preco_link_valido(_url text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(length(_url) <= 500 AND _url !~ '\s' AND _url ~*
    '^https://([a-z0-9-]+\.)*(airbnb\.(com|com\.br|pt|es|co\.uk|fr|it|de)|booking\.com|vrbo\.com)/.+', false)
$$;

CREATE TABLE IF NOT EXISTS public.precos_concorrentes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  url         text NOT NULL CONSTRAINT precos_link_valido CHECK (public.preco_link_valido(url)),
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, url)
);

CREATE OR REPLACE FUNCTION public.tg_precos_max_concorrentes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- trava por imóvel: dois envios ao mesmo tempo não passam de 5
  PERFORM pg_advisory_xact_lock(hashtextextended('precos:' || NEW.property_id::text, 0));
  IF (SELECT count(*) FROM public.precos_concorrentes WHERE property_id = NEW.property_id) >= 5 THEN
    RAISE EXCEPTION 'No maximo 5 concorrentes por imovel' USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_precos_max_concorrentes ON public.precos_concorrentes;
CREATE TRIGGER trg_precos_max_concorrentes BEFORE INSERT ON public.precos_concorrentes
  FOR EACH ROW EXECUTE FUNCTION public.tg_precos_max_concorrentes();

CREATE TABLE IF NOT EXISTS public.precos_sugestoes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  data           date NOT NULL,
  valor_sugerido numeric(10,2) NOT NULL CHECK (valor_sugerido > 0),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 500),
  status         text NOT NULL DEFAULT 'pendente'
                 CHECK (status IN ('pendente', 'aprovada', 'editada', 'recusada')),
  valor_final    numeric(10,2) CHECK (valor_final > 0),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  decidido_em    timestamptz,
  decidido_por   uuid,
  CONSTRAINT precos_decisao_coerente CHECK (
    (status = 'pendente' AND valor_final IS NULL AND decidido_em IS NULL)
    OR (status = 'recusada' AND valor_final IS NULL AND decidido_em IS NOT NULL)
    OR (status IN ('aprovada', 'editada') AND valor_final IS NOT NULL AND decidido_em IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_precos_pendente_por_data
  ON public.precos_sugestoes (property_id, data) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS idx_precos_sugestoes_imovel ON public.precos_sugestoes (property_id, data);

-- Sugestão nova respeita a faixa definida pelo anfitrião.
CREATE OR REPLACE FUNCTION public.tg_precos_dentro_da_faixa()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record;
BEGIN
  SELECT * INTO c FROM public.precos_config WHERE property_id = NEW.property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Imovel sem preco minimo e maximo' USING ERRCODE = '22023';
  END IF;
  IF NEW.valor_sugerido NOT BETWEEN c.preco_min AND c.preco_max THEN
    RAISE EXCEPTION 'Sugestao fora da faixa do anfitriao' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_precos_dentro_da_faixa ON public.precos_sugestoes;
CREATE TRIGGER trg_precos_dentro_da_faixa BEFORE INSERT ON public.precos_sugestoes
  FOR EACH ROW EXECUTE FUNCTION public.tg_precos_dentro_da_faixa();

-- Decisão do anfitrião. Valor diferente do sugerido = 'editada'.
CREATE OR REPLACE FUNCTION public.preco_decidir(_id uuid, _acao text, _valor numeric DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record; novo text; final numeric(10,2);
BEGIN
  SELECT x.* INTO s FROM public.precos_sugestoes x JOIN public.properties p ON p.id = x.property_id
   WHERE x.id = _id AND p.owner_id = auth.uid() FOR UPDATE OF x;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sugestao nao encontrada' USING ERRCODE = '42501'; END IF;
  IF s.status <> 'pendente' THEN RAISE EXCEPTION 'Sugestao ja decidida' USING ERRCODE = '22023'; END IF;
  IF _acao = 'recusar' THEN
    novo := 'recusada';
  ELSIF _acao = 'aprovar' THEN
    final := COALESCE(_valor, s.valor_sugerido);
    IF final <= 0 THEN RAISE EXCEPTION 'Valor invalido' USING ERRCODE = '22023'; END IF;
    novo := CASE WHEN final = s.valor_sugerido THEN 'aprovada' ELSE 'editada' END;
  ELSE
    RAISE EXCEPTION 'Acao invalida' USING ERRCODE = '22023';
  END IF;
  UPDATE public.precos_sugestoes
     SET status = novo, valor_final = final, decidido_em = now(), decidido_por = auth.uid() WHERE id = _id;
  RETURN novo;
END $$;

ALTER TABLE public.precos_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.precos_concorrentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.precos_sugestoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS precos_config_dono ON public.precos_config;
CREATE POLICY precos_config_dono ON public.precos_config FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_id AND p.owner_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_id AND p.owner_id = auth.uid()));
DROP POLICY IF EXISTS precos_concorrentes_dono ON public.precos_concorrentes;
CREATE POLICY precos_concorrentes_dono ON public.precos_concorrentes FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_id AND p.owner_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_id AND p.owner_id = auth.uid()));
DROP POLICY IF EXISTS precos_sugestoes_dono_le ON public.precos_sugestoes;
CREATE POLICY precos_sugestoes_dono_le ON public.precos_sugestoes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_id AND p.owner_id = auth.uid()));

REVOKE ALL ON public.precos_config, public.precos_concorrentes, public.precos_sugestoes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.precos_config TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.precos_concorrentes TO authenticated;
GRANT SELECT ON public.precos_sugestoes TO authenticated;
GRANT ALL ON public.precos_config, public.precos_concorrentes, public.precos_sugestoes TO service_role;
REVOKE ALL ON FUNCTION public.preco_decidir(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preco_decidir(uuid, text, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
