-- =============================================================================
-- 0066 — Itens quebrados: "Cheguei" e relato em até 2 horas
-- =============================================================================
-- O hóspede, pelo link da estadia, toca em "Cheguei" e pode relatar item quebrado
-- (item, descrição, fotos). O relato:
--   * tem horário do SERVIDOR (reportado_em = now(); o cliente não informa hora);
--   * conta 2h a partir do "Cheguei"; sem ele, do horário previsto do check-in
--     (checkin_date + properties.checkin_time, no fuso do app);
--   * é aceito mesmo atrasado e fica marcado fora_do_prazo = true;
--   * fica ligado à estadia (guest_registrations) SEM tocar em assinaturas nem nos
--     PDFs assinados (nenhuma coluna ou linha de assinaturas é alterada).
-- A cláusula no termo padrão vai na 0067, INATIVA.
--
-- Volta atrás: DROP TABLE itens_quebrados CASCADE;
--   ALTER TABLE guest_registrations DROP COLUMN chegada_confirmada_em;
--   (as fotos ficam no bucket 'itens-quebrados' até serem removidas à mão)
-- =============================================================================

ALTER TABLE public.guest_registrations
  ADD COLUMN IF NOT EXISTS chegada_confirmada_em timestamptz;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('itens-quebrados', 'itens-quebrados', false, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.itens_quebrados (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  registration_id uuid REFERENCES public.guest_registrations(id) ON DELETE SET NULL,
  guest_name      text NOT NULL,                       -- cópia: o cadastro pode ser apagado
  item            text NOT NULL CHECK (length(btrim(item)) BETWEEN 1 AND 120),
  descricao       text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 1 AND 2000),
  fotos           jsonb NOT NULL DEFAULT '[]'::jsonb
                  CHECK (jsonb_typeof(fotos) = 'array' AND jsonb_array_length(fotos) <= 5),
  reportado_em    timestamptz NOT NULL DEFAULT now(),  -- horário do servidor
  chegada_em      timestamptz,                         -- "Cheguei" no momento do relato
  previsto_em     timestamptz NOT NULL,                -- check-in previsto no momento do relato
  prazo_base      text NOT NULL CHECK (prazo_base IN ('cheguei', 'checkin_previsto')),
  prazo_limite    timestamptz NOT NULL,                -- base + 2h, congelado
  fora_do_prazo   boolean NOT NULL,
  fotos_apagadas_em timestamptz,                       -- retenção: fotos somem 30 dias após o relato; o texto fica
  status          text NOT NULL DEFAULT 'novo' CHECK (status IN ('novo', 'visto', 'resolvido')),
  status_em       timestamptz,
  ip              inet,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_itens_quebrados_imovel
  ON public.itens_quebrados (property_id, reportado_em DESC);
CREATE INDEX IF NOT EXISTS idx_itens_quebrados_estadia
  ON public.itens_quebrados (registration_id) WHERE registration_id IS NOT NULL;

ALTER TABLE public.itens_quebrados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS itens_quebrados_dono_le ON public.itens_quebrados;
CREATE POLICY itens_quebrados_dono_le ON public.itens_quebrados
  FOR SELECT TO authenticated
  USING (public.is_admin()
         OR EXISTS (SELECT 1 FROM public.properties p
                     WHERE p.id = property_id AND p.owner_id = auth.uid()));

-- Nenhuma escrita direta: relato entra pela função (servidor); status muda pela função do dono.
REVOKE ALL ON public.itens_quebrados FROM anon, authenticated;
GRANT SELECT ON public.itens_quebrados TO authenticated;
GRANT ALL ON public.itens_quebrados TO service_role;

-- O relato é registro: só status/status_em podem mudar.
CREATE OR REPLACE FUNCTION public.tg_itens_quebrados_imutavel()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Única exceção sobre as fotos: a retenção (30 dias) esvazia a lista e carimba a data.
  IF OLD.fotos <> '[]'::jsonb AND NEW.fotos = '[]'::jsonb AND NEW.fotos_apagadas_em IS NOT NULL
     AND OLD.fotos_apagadas_em IS NULL
     AND (NEW.id, NEW.property_id, NEW.registration_id, NEW.item, NEW.descricao, NEW.reportado_em,
          NEW.prazo_limite, NEW.fora_do_prazo, NEW.chegada_em, NEW.previsto_em, NEW.prazo_base)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.property_id, OLD.registration_id, OLD.item, OLD.descricao, OLD.reportado_em,
          OLD.prazo_limite, OLD.fora_do_prazo, OLD.chegada_em, OLD.previsto_em, OLD.prazo_base) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.property_id, NEW.registration_id, NEW.guest_name, NEW.item, NEW.descricao,
      NEW.fotos, NEW.reportado_em, NEW.chegada_em, NEW.previsto_em, NEW.prazo_base,
      NEW.prazo_limite, NEW.fora_do_prazo, NEW.ip)
     IS DISTINCT FROM
     (OLD.id, OLD.property_id, OLD.registration_id, OLD.guest_name, OLD.item, OLD.descricao,
      OLD.fotos, OLD.reportado_em, OLD.chegada_em, OLD.previsto_em, OLD.prazo_base,
      OLD.prazo_limite, OLD.fora_do_prazo, OLD.ip) THEN
    -- exceção: o cadastro apagado zera registration_id (ON DELETE SET NULL)
    IF NEW.registration_id IS NULL AND OLD.registration_id IS NOT NULL
       AND (NEW.id, NEW.property_id, NEW.item, NEW.descricao, NEW.fotos, NEW.reportado_em,
            NEW.prazo_limite, NEW.fora_do_prazo)
           IS NOT DISTINCT FROM
           (OLD.id, OLD.property_id, OLD.item, OLD.descricao, OLD.fotos, OLD.reportado_em,
            OLD.prazo_limite, OLD.fora_do_prazo) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Relato de item quebrado nao pode ser alterado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_itens_quebrados_imutavel ON public.itens_quebrados;
CREATE TRIGGER trg_itens_quebrados_imutavel
  BEFORE UPDATE ON public.itens_quebrados
  FOR EACH ROW EXECUTE FUNCTION public.tg_itens_quebrados_imutavel();

-- Fotos: o dono do imóvel lê (pasta = id do imóvel), como em 'documentos'.
DROP POLICY IF EXISTS itens_quebrados_fotos_dono_le ON storage.objects;
CREATE POLICY itens_quebrados_fotos_dono_le ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'itens-quebrados'
    AND (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (public.is_admin() OR EXISTS (
          SELECT 1 FROM public.properties p
           WHERE p.id = ((storage.foldername(name))[1])::uuid AND p.owner_id = auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- Prazo: a única conta de "até 2h" do sistema
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.item_prazo(_registration_id uuid)
RETURNS TABLE (previsto_em timestamptz, chegada_em timestamptz, base text, base_em timestamptz, limite_em timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; tz text := public.app_setting('timezone', 'America/Sao_Paulo');
BEGIN
  SELECT g.checkin_date, g.chegada_confirmada_em, p.checkin_time INTO r
    FROM public.guest_registrations g JOIN public.properties p ON p.id = g.property_id
   WHERE g.id = _registration_id;
  IF NOT FOUND THEN RETURN; END IF;
  previsto_em := (r.checkin_date + r.checkin_time) AT TIME ZONE tz;
  chegada_em  := r.chegada_confirmada_em;
  base        := CASE WHEN r.chegada_confirmada_em IS NOT NULL THEN 'cheguei' ELSE 'checkin_previsto' END;
  base_em     := COALESCE(r.chegada_confirmada_em, previsto_em);
  limite_em   := base_em + interval '2 hours';
  RETURN NEXT;
END $$;

-- "Cheguei": idempotente. Vale o PRIMEIRO toque (senão o hóspede empurraria o prazo).
CREATE OR REPLACE FUNCTION public.guest_chegada(_registration_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g record; tz text := public.app_setting('timezone', 'America/Sao_Paulo');
        hoje date := (now() AT TIME ZONE tz)::date; ja boolean; pz record;
BEGIN
  SELECT * INTO g FROM public.guest_registrations WHERE id = _registration_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cadastro nao encontrado' USING ERRCODE = 'P0002'; END IF;
  ja := g.chegada_confirmada_em IS NOT NULL;
  IF NOT ja THEN
    IF hoje < g.checkin_date OR hoje > g.checkout_date THEN
      RAISE EXCEPTION 'O botao Cheguei fica disponivel do dia do check-in ao dia do check-out' USING ERRCODE = '22023';
    END IF;
    UPDATE public.guest_registrations SET chegada_confirmada_em = now() WHERE id = g.id;
  END IF;
  SELECT * INTO pz FROM public.item_prazo(_registration_id);
  RETURN jsonb_build_object('ja_registrada', ja, 'chegada_em', pz.chegada_em,
                            'previsto_em', pz.previsto_em, 'limite_em', pz.limite_em, 'base', pz.base);
END $$;

-- Grava o relato. Fotos já foram enviadas ao bucket pelo servidor, em <imovel>/<id>/<n>.<ext>.
CREATE OR REPLACE FUNCTION public.item_quebrado_registrar(
  _id uuid, _registration_id uuid, _item text, _descricao text, _fotos jsonb, _ip inet DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g record; pz record; nome text; agora timestamptz := now(); fora boolean; n int; f jsonb;
BEGIN
  SELECT * INTO g FROM public.guest_registrations WHERE id = _registration_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cadastro nao encontrado' USING ERRCODE = 'P0002'; END IF;

  IF _fotos IS NULL OR jsonb_typeof(_fotos) <> 'array' OR jsonb_array_length(_fotos) > 5 THEN
    RAISE EXCEPTION 'No maximo 5 fotos' USING ERRCODE = '22023';
  END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(_fotos) LOOP
    IF jsonb_typeof(f) <> 'string' OR (f #>> '{}') NOT LIKE g.property_id::text || '/' || _id::text || '/%' THEN
      RAISE EXCEPTION 'Caminho de foto invalido' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT count(*) INTO n FROM public.itens_quebrados WHERE registration_id = _registration_id;
  IF n >= 20 THEN RAISE EXCEPTION 'Limite de relatos desta estadia atingido' USING ERRCODE = '54000'; END IF;

  SELECT * INTO pz FROM public.item_prazo(_registration_id);
  fora := agora > pz.limite_em;

  SELECT COALESCE((SELECT full_name FROM public.guest_people
                    WHERE registration_id = _registration_id ORDER BY is_primary DESC, created_at LIMIT 1), 'Hóspede')
    INTO nome;

  INSERT INTO public.itens_quebrados
    (id, property_id, registration_id, guest_name, item, descricao, fotos, reportado_em,
     chegada_em, previsto_em, prazo_base, prazo_limite, fora_do_prazo, ip)
  VALUES (_id, g.property_id, _registration_id, nome, btrim(_item), btrim(_descricao), _fotos, agora,
          pz.chegada_em, pz.previsto_em, pz.base, pz.limite_em, fora, _ip);

  RETURN jsonb_build_object('id', _id, 'reportado_em', agora, 'fora_do_prazo', fora,
                            'prazo_limite', pz.limite_em, 'base', pz.base, 'guest_name', nome,
                            'property_id', g.property_id);
END $$;

-- Dono: marcar como visto/resolvido.
CREATE OR REPLACE FUNCTION public.item_quebrado_status(_id uuid, _status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _status NOT IN ('novo', 'visto', 'resolvido') THEN
    RAISE EXCEPTION 'Status invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE public.itens_quebrados i SET status = _status, status_em = now()
   WHERE i.id = _id AND EXISTS (SELECT 1 FROM public.properties p WHERE p.id = i.property_id AND p.owner_id = auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Relato nao encontrado' USING ERRCODE = '42501'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.item_prazo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_chegada(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.item_quebrado_registrar(uuid, uuid, text, text, jsonb, inet) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.item_quebrado_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_prazo(uuid), public.guest_chegada(uuid),
  public.item_quebrado_registrar(uuid, uuid, text, text, jsonb, inet) TO service_role;
GRANT EXECUTE ON FUNCTION public.item_quebrado_status(uuid, text) TO authenticated;
