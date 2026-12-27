-- =============================================================================
-- 0071 — WhatsApp do hóspede (Meta Cloud API, número único)
-- =============================================================================
--  * DESLIGADO: nada sai nem entra sem WHATSAPP_ENABLED=true nas funções, e o aceite só
--    aparece no cadastro com app_settings.whatsapp_ativo = 'true'.
--  * Toda a regra de roteamento fica em whatsapp_receber(): telefone -> estadia -> imóvel.
--  * Conversa do WhatsApp é separada da do link: o histórico do titular (que pode ter a
--    senha da porta) não aparece para os outros hóspedes da mesma estadia.
-- Volta atrás: app_settings.whatsapp_ativo='false' e WHATSAPP_ENABLED=false bastam.
--   Estrutura: DROP TABLE whatsapp_entradas, whatsapp_contatos; as colunas novas são aditivas.
-- =============================================================================
INSERT INTO public.app_settings (key, value, description)
VALUES ('whatsapp_ativo', 'false', 'Mostra no cadastro do hóspede o aceite para WhatsApp. Ligar junto com WHATSAPP_ENABLED.')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.whatsapp_ativo() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT value = 'true' FROM public.app_settings WHERE key = 'whatsapp_ativo'), false)
$$;

ALTER TABLE public.guest_registrations
  ADD COLUMN IF NOT EXISTS whatsapp_aceite_em timestamptz,
  ADD COLUMN IF NOT EXISTS whatsapp_aceite_versao text;
ALTER TABLE public.guest_sessions
  ADD COLUMN IF NOT EXISTS canal text NOT NULL DEFAULT 'web' CHECK (canal IN ('web', 'whatsapp')),
  ADD COLUMN IF NOT EXISTS atendimento text NOT NULL DEFAULT 'ia' CHECK (atendimento IN ('ia', 'humano')),
  ADD COLUMN IF NOT EXISTS titular boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS wa_phone text,
  ADD COLUMN IF NOT EXISTS wa_ultima_entrada_em timestamptz,
  ADD COLUMN IF NOT EXISTS precisa_atencao_em timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS uq_guest_sessions_wa ON public.guest_sessions (registration_id, wa_phone) WHERE canal = 'whatsapp';
ALTER TABLE public.guest_messages
  ADD COLUMN IF NOT EXISTS autor text CHECK (autor IN ('hospede', 'assistente', 'anfitriao')),
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS envio_status text CHECK (envio_status IN ('enviando', 'sent', 'delivered', 'read', 'failed')),
  ADD COLUMN IF NOT EXISTS envio_erro text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_guest_messages_provider ON public.guest_messages (provider_message_id);

-- Só dígitos, com DDI. Celular brasileiro sempre COM o nono dígito: a Meta costuma mandar sem.
CREATE OR REPLACE FUNCTION public.telefone_canonico(_t text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN d ~ '^55[1-9][0-9][6-9][0-9]{7}$' THEN left(d, 4) || '9' || substr(d, 5) ELSE d END
    FROM (SELECT public.normalize_phone(_t) AS d) x
$$;
CREATE INDEX IF NOT EXISTS idx_guest_people_tel ON public.guest_people (public.telefone_canonico(phone_e164));

-- Uma linha por mensagem recebida: a chave é o id da Meta, que reenvia a mesma.
CREATE TABLE IF NOT EXISTS public.whatsapp_entradas (
  wa_id         text PRIMARY KEY,
  phone         text NOT NULL,
  session_id    uuid REFERENCES public.guest_sessions(id) ON DELETE CASCADE,
  recebido_em   timestamptz NOT NULL DEFAULT now(),
  processado_em timestamptz
);
CREATE INDEX IF NOT EXISTS idx_wa_entradas_phone ON public.whatsapp_entradas (phone, recebido_em);
-- Qual estadia a pessoa escolheu, quando tem mais de uma.
CREATE TABLE IF NOT EXISTS public.whatsapp_contatos (
  phone           text PRIMARY KEY,
  registration_id uuid REFERENCES public.guest_registrations(id) ON DELETE SET NULL,
  opcoes          jsonb,
  pergunta        text,
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.whatsapp_entradas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_contatos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_entradas, public.whatsapp_contatos FROM anon, authenticated;
GRANT ALL ON public.whatsapp_entradas, public.whatsapp_contatos TO service_role;

CREATE OR REPLACE FUNCTION public.whatsapp_receber(_wa_id text, _phone text, _texto text, _tipo text DEFAULT 'text', _em timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p text := public.telefone_canonico(_phone); cmd text := lower(btrim(COALESCE(_texto, ''), E' \t\n.!'));
  txt text := NULLIF(btrim(left(_texto, 2000)), ''); ops jsonb; c record; e jsonb; s record; mudo boolean; escolheu boolean := false;
BEGIN
  IF p IS NULL OR COALESCE(_wa_id, '') = '' THEN RETURN jsonb_build_object('acao', 'ignorar'); END IF;
  DELETE FROM public.whatsapp_entradas WHERE recebido_em < now() - interval '30 days';
  INSERT INTO public.whatsapp_entradas (wa_id, phone) VALUES (_wa_id, p) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('acao', 'duplicada'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('wa:' || p, 0));
  UPDATE public.whatsapp_entradas SET processado_em = now() WHERE wa_id = _wa_id;
  IF (SELECT count(*) FROM public.whatsapp_entradas WHERE phone = p AND recebido_em > now() - interval '1 hour') > 60 THEN
    RETURN jsonb_build_object('acao', 'ignorar');
  END IF;

  IF cmd IN ('parar', 'pare', 'stop', 'unsubscribe', 'descadastrar', 'detener') THEN
    INSERT INTO public.suppressions (channel, address, reason) VALUES ('whatsapp', p, 'pedido_de_parar')
      ON CONFLICT (channel, address) DO UPDATE SET reason = 'pedido_de_parar' WHERE public.suppressions.reason <> 'pedido_de_parar';
    RETURN jsonb_build_object('acao', CASE WHEN FOUND THEN 'parou' ELSE 'ignorar' END);
  END IF;
  IF cmd IN ('voltar', 'start', 'volver') THEN
    DELETE FROM public.suppressions WHERE channel = 'whatsapp' AND address = p;
    IF FOUND THEN RETURN jsonb_build_object('acao', 'voltou'); END IF;
  END IF;
  -- Quem escreveu para nós está alcançável: some o bloqueio por erro de entrega, não o pedido de parar.
  DELETE FROM public.suppressions WHERE channel = 'whatsapp' AND address = p AND reason <> 'pedido_de_parar';
  mudo := EXISTS (SELECT 1 FROM public.suppressions WHERE channel = 'whatsapp' AND address = p);

  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.checkin_date, x.imovel) INTO ops FROM (
    SELECT DISTINCT ON (r.property_id, r.checkin_date) r.id AS registration_id, r.property_id, r.checkin_date, r.checkout_date,
           pr.name AS imovel, r.locale, gp.full_name AS nome, gp.is_primary AS titular, pr.ai_enabled
      FROM public.guest_people gp
      JOIN public.guest_registrations r ON r.id = gp.registration_id
      JOIN public.properties pr ON pr.id = r.property_id AND pr.archived_at IS NULL
      LEFT JOIN public.reservations rv ON rv.id = r.reservation_id
     WHERE public.telefone_canonico(gp.phone_e164) = p AND r.checkout_date >= public.app_today()
       AND rv.status IS DISTINCT FROM 'cancelled' AND public.subscription_is_active(pr.owner_id)
     ORDER BY r.property_id, r.checkin_date, gp.is_primary DESC, r.created_at DESC) x;
  IF ops IS NULL THEN RETURN jsonb_build_object('acao', CASE WHEN mudo THEN 'ignorar' ELSE 'sem_estadia' END); END IF;

  INSERT INTO public.whatsapp_contatos (phone) VALUES (p) ON CONFLICT DO NOTHING;
  SELECT * INTO c FROM public.whatsapp_contatos WHERE phone = p;
  IF jsonb_array_length(ops) = 1 THEN
    e := ops -> 0;
  ELSE
    IF cmd NOT IN ('trocar', 'change', 'cambiar') THEN
      IF c.opcoes IS NOT NULL AND cmd ~ '^[1-9]$' THEN
        SELECT o INTO e FROM jsonb_array_elements(ops) o WHERE o ->> 'registration_id' = c.opcoes ->> (cmd::int - 1);
        escolheu := e IS NOT NULL;
      END IF;
      IF e IS NULL AND c.opcoes IS NULL THEN
        SELECT o INTO e FROM jsonb_array_elements(ops) o WHERE o ->> 'registration_id' = c.registration_id::text;
      END IF;
    ELSE
      txt := NULL;
    END IF;
    IF e IS NULL THEN
      UPDATE public.whatsapp_contatos SET registration_id = NULL, atualizado_em = now(),
             opcoes = (SELECT jsonb_agg(o -> 'registration_id') FROM jsonb_array_elements(ops) o),
             pergunta = CASE WHEN cmd ~ '^[0-9]$' THEN pergunta ELSE txt END WHERE phone = p;
      RETURN jsonb_build_object('acao', CASE WHEN mudo THEN 'ignorar' ELSE 'escolher' END, 'locale', ops -> 0 ->> 'locale',
        'opcoes', (SELECT jsonb_agg(jsonb_build_object('imovel', o ->> 'imovel', 'checkin', o ->> 'checkin_date', 'checkout', o ->> 'checkout_date')) FROM jsonb_array_elements(ops) o));
    END IF;
    IF escolheu THEN txt := c.pergunta; _tipo := 'text'; END IF;
  END IF;
  UPDATE public.whatsapp_contatos SET registration_id = (e ->> 'registration_id')::uuid, opcoes = NULL, pergunta = NULL, atualizado_em = now() WHERE phone = p;

  INSERT INTO public.guest_sessions (property_id, registration_id, token_hash, guest_name, guest_phone_e164, locale, expires_at, canal, wa_phone, titular)
  VALUES ((e ->> 'property_id')::uuid, (e ->> 'registration_id')::uuid, public.hash_token(public.generate_token(32)), e ->> 'nome', p, e ->> 'locale',
          (e ->> 'checkout_date')::date + 2, 'whatsapp', p, (e ->> 'titular')::boolean)
  ON CONFLICT (registration_id, wa_phone) WHERE canal = 'whatsapp' DO UPDATE SET updated_at = now()
  RETURNING * INTO s;
  UPDATE public.guest_sessions SET wa_ultima_entrada_em = GREATEST(wa_ultima_entrada_em, LEAST(_em, now())) WHERE id = s.id;
  IF escolheu AND txt IS NULL THEN
    RETURN jsonb_build_object('acao', CASE WHEN mudo THEN 'ignorar' ELSE 'escolhida' END, 'locale', s.locale, 'imovel', e ->> 'imovel');
  END IF;

  INSERT INTO public.guest_messages (session_id, role, content, autor, provider_message_id)
  VALUES (s.id, 'user', COALESCE(txt, '[' || COALESCE(_tipo, 'mensagem') || ' recebido, sem texto]'), 'hospede', _wa_id);
  UPDATE public.guest_sessions SET message_count = message_count + 1, last_message_at = now() WHERE id = s.id;
  UPDATE public.whatsapp_entradas SET session_id = s.id, processado_em = NULL WHERE wa_id = _wa_id;
  RETURN jsonb_build_object('session_id', s.id, 'locale', s.locale, 'texto', txt, 'acao', CASE
    WHEN s.atendimento = 'humano' OR mudo OR NOT (e ->> 'ai_enabled')::boolean THEN 'humano'
    WHEN s.message_count >= 200 THEN 'humano'
    WHEN txt IS NULL THEN 'midia' ELSE 'ia' END);
END $$;

-- Senha e instruções de entrada: de 24h antes do check-in até o check-out, e só para o titular.
CREATE OR REPLACE FUNCTION public.assistente_contexto(_session uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s record; pode boolean; info text; seg text;
BEGIN
  SELECT gs.*, r.checkin_date, r.checkout_date, p.name AS imovel, p.ai_config, p.ai_prompt, p.checkin_time, p.checkout_time,
         p.condo_name, p.block, p.apt_number INTO s
    FROM public.guest_sessions gs JOIN public.properties p ON p.id = gs.property_id
    LEFT JOIN public.guest_registrations r ON r.id = gs.registration_id WHERE gs.id = _session;
  IF NOT FOUND THEN RETURN NULL; END IF;
  pode := COALESCE(s.titular AND now() BETWEEN
      ((s.checkin_date + COALESCE(s.checkin_time, '15:00')) AT TIME ZONE public.app_tz()) - interval '24 hours'
      AND ((s.checkout_date + COALESCE(s.checkout_time, '11:00')) AT TIME ZONE public.app_tz()), false);
  IF pode THEN
    info := s.ai_prompt;
  ELSIF public.build_ai_prompt(s.ai_config) IS NOT NULL THEN
    info := public.build_ai_prompt(s.ai_config - 'lock' - 'access');
    -- a mesma senha pode ter sido repetida em outro campo
    FOR seg IN SELECT m[1] FROM regexp_matches(COALESCE(s.ai_config ->> 'lock', '') || ' ' || COALESCE(s.ai_config ->> 'access', ''), '([0-9][0-9*#-]{2,}[0-9*#])', 'g') m LOOP
      info := replace(info, seg, '[reservado]');
    END LOOP;
  ELSE
    SELECT string_agg(l, E'\n') INTO info FROM regexp_split_to_table(COALESCE(s.ai_prompt, ''), E'\n') l
     WHERE l !~* '(senha|c[oó]digo|fechadura|cofre|chave|password|lock|key|clave)';
  END IF;
  RETURN jsonb_build_object('imovel', s.imovel, 'hospede', s.guest_name, 'locale', s.locale, 'atendimento', s.atendimento,
    'checkin_date', s.checkin_date, 'checkout_date', s.checkout_date, 'checkin_time', s.checkin_time, 'checkout_time', s.checkout_time,
    'unidade', NULLIF(concat_ws(' · ', s.condo_name, 'Bloco ' || NULLIF(s.block, ''), 'Apto ' || NULLIF(s.apt_number, '')), ''),
    'info', NULLIF(info, ''), 'acesso_liberado', pode, 'titular', s.titular, 'wa_phone', s.wa_phone,
    'historico', COALESCE((SELECT jsonb_agg(jsonb_build_object('role', h.role, 'content', h.content) ORDER BY h.created_at) FROM (
        SELECT m.role, m.content, m.created_at FROM public.guest_messages m
         WHERE m.session_id = _session AND m.role IN ('user', 'assistant') AND m.envio_status IS DISTINCT FROM 'failed'
         ORDER BY m.created_at DESC LIMIT 30) h), '[]'));
END $$;

-- Aviso ao anfitrião: no máximo um por conversa, por motivo, por hora.
CREATE OR REPLACE FUNCTION public.conversa_avisar(_session uuid, _motivo text, _texto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record;
BEGIN
  UPDATE public.guest_sessions SET precisa_atencao_em = now() WHERE id = _session;
  SELECT s.guest_name, p.name, p.owner_id, pf.email INTO d FROM public.guest_sessions s JOIN public.properties p ON p.id = s.property_id
    JOIN public.profiles pf ON pf.user_id = p.owner_id WHERE s.id = _session;
  PERFORM public.enqueue_notification('email', 'conversa-atencao',
    jsonb_build_object('property_name', d.name, 'guest_name', d.guest_name, 'motivo', _motivo, 'texto', left(_texto, 500)),
    d.email, NULL, d.owner_id, format('conversa:%s:%s:%s', _session, _motivo, to_char(now(), 'YYYYMMDDHH24')), 'pt', 'guest_sessions', _session::text);
END $$;

-- Mensagem recebida que ninguém tratou (queda no meio): avisa o anfitrião em vez de sumir.
CREATE OR REPLACE FUNCTION public.whatsapp_pendentes() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x record; n int := 0;
BEGIN
  FOR x IN UPDATE public.whatsapp_entradas SET processado_em = now()
      WHERE processado_em IS NULL AND recebido_em < now() - interval '3 minutes' RETURNING session_id, wa_id LOOP
    PERFORM public.conversa_avisar(x.session_id, 'falha', (SELECT content FROM public.guest_messages WHERE provider_message_id = x.wa_id));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Status da Meta chega fora de ordem: só anda para a frente.
CREATE OR REPLACE FUNCTION public.whatsapp_status(_wamid text, _status text, _codigo int DEFAULT NULL, _erro text DEFAULT NULL, _phone text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ordem text[] := ARRAY['enviando', 'sent', 'delivered', 'read'];
BEGIN
  IF _status NOT IN ('sent', 'delivered', 'read', 'failed') THEN RETURN; END IF;
  UPDATE public.guest_messages SET envio_status = _status, envio_erro = CASE WHEN _status = 'failed' THEN left(_erro, 500) END
   WHERE provider_message_id = _wamid AND role = 'assistant' AND envio_status IS DISTINCT FROM 'failed'
     AND ((_status = 'failed' AND envio_status NOT IN ('delivered', 'read'))
       OR array_position(ordem, _status) > COALESCE(array_position(ordem, envio_status), 0));
  IF _status = 'failed' THEN
    UPDATE public.notifications SET status = 'failed', last_error = left(_erro, 500) WHERE provider_message_id = _wamid AND channel = 'whatsapp';
    -- 131026 = número não recebe WhatsApp. 131047 (janela de 24h) NÃO é erro do número.
    IF _codigo = 131026 AND _phone IS NOT NULL THEN
      INSERT INTO public.suppressions (channel, address, reason) VALUES ('whatsapp', public.telefone_canonico(_phone), 'meta_error_131026') ON CONFLICT DO NOTHING;
    END IF;
  END IF;
END $$;

-- ---- anfitrião --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.conversa_assumir(_session uuid, _assumir boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.guest_sessions s SET atendimento = CASE WHEN _assumir THEN 'humano' ELSE 'ia' END, precisa_atencao_em = NULL
   WHERE s.id = _session AND s.canal = 'whatsapp' AND EXISTS (SELECT 1 FROM public.properties p WHERE p.id = s.property_id AND p.owner_id = auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversa nao encontrada' USING ERRCODE = '42501'; END IF;
END $$;

-- Reserva a resposta ANTES de enviar. _id vem da tela: repetir o clique não envia duas vezes.
CREATE OR REPLACE FUNCTION public.conversa_preparar(_session uuid, _user uuid, _id uuid, _texto text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record;
BEGIN
  SELECT gs.* INTO s FROM public.guest_sessions gs JOIN public.properties p ON p.id = gs.property_id
   WHERE gs.id = _session AND gs.canal = 'whatsapp' AND p.owner_id = _user FOR UPDATE OF gs;
  IF NOT FOUND THEN RETURN jsonb_build_object('erro', 'nao_encontrada'); END IF;
  IF EXISTS (SELECT 1 FROM public.guest_messages WHERE id = _id) THEN RETURN jsonb_build_object('erro', 'repetida'); END IF;
  IF EXISTS (SELECT 1 FROM public.suppressions WHERE channel = 'whatsapp' AND address = s.wa_phone) THEN RETURN jsonb_build_object('erro', 'parou'); END IF;
  IF s.wa_ultima_entrada_em IS NULL OR s.wa_ultima_entrada_em < now() - interval '24 hours' THEN RETURN jsonb_build_object('erro', 'janela'); END IF;
  UPDATE public.guest_sessions SET atendimento = 'humano', precisa_atencao_em = NULL, last_message_at = now() WHERE id = _session;
  INSERT INTO public.guest_messages (id, session_id, role, content, autor, envio_status) VALUES (_id, _session, 'assistant', btrim(_texto), 'anfitriao', 'enviando');
  RETURN jsonb_build_object('phone', s.wa_phone);
END $$;

-- Resposta da IA: só reserva se o anfitrião não assumiu enquanto ela pensava.
CREATE OR REPLACE FUNCTION public.assistente_preparar(_session uuid, _texto text, _uso jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m uuid;
BEGIN
  PERFORM 1 FROM public.guest_sessions s WHERE s.id = _session AND s.atendimento = 'ia'
     AND NOT EXISTS (SELECT 1 FROM public.suppressions x WHERE x.channel = 'whatsapp' AND x.address = s.wa_phone) FOR UPDATE OF s;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.guest_messages (session_id, role, content, autor, envio_status, token_usage)
  VALUES (_session, 'assistant', _texto, 'assistente', 'enviando', _uso) RETURNING id INTO m;
  UPDATE public.guest_sessions SET last_message_at = now() WHERE id = _session;
  RETURN m;
END $$;
CREATE OR REPLACE FUNCTION public.conversa_enviada(_id uuid, _wamid text, _erro text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.guest_messages SET provider_message_id = _wamid, envio_erro = left(_erro, 500),
         envio_status = CASE WHEN _wamid IS NULL THEN 'failed' ELSE 'sent' END WHERE id = _id AND envio_status = 'enviando'
$$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['whatsapp_receber(text,text,text,text,timestamptz)', 'assistente_contexto(uuid)', 'conversa_avisar(uuid,text,text)',
      'whatsapp_pendentes()', 'whatsapp_status(text,text,int,text,text)', 'conversa_preparar(uuid,uuid,uuid,text)',
      'assistente_preparar(uuid,text,jsonb)', 'conversa_enviada(uuid,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.conversa_assumir(uuid, boolean), public.whatsapp_ativo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conversa_assumir(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ativo() TO anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
