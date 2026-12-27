-- =============================================================================
-- 0070 — Suporte ao anfitrião
-- =============================================================================
--  * Chamado, mensagens, anexos privados, imóvel opcional e status.
--  * Escrita só por função. Anfitrião vê os dele; admin vê todos; diarista, nada.
--  * Agente futuro: entra com um token preso a UM chamado, com validade. Não usa a
--    x-agent-key do Airbnb, que também lê a credencial do canal.
-- Volta atrás: DROP TABLE suporte_agente_acessos, suporte_mensagens, suporte_chamados CASCADE;
--   (anexos ficam no bucket 'suporte-anexos')
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('suporte-anexos', 'suporte-anexos', false, 10485760, ARRAY['image/jpeg','image/png','image/webp','application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.suporte_chamados (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  property_id   uuid REFERENCES public.properties(id) ON DELETE SET NULL,
  assunto       text NOT NULL CHECK (length(btrim(assunto)) BETWEEN 3 AND 120),
  status        text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'respondido', 'resolvido')),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_suporte_dono ON public.suporte_chamados (owner_id, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS idx_suporte_fila ON public.suporte_chamados (status, atualizado_em DESC);

CREATE TABLE IF NOT EXISTS public.suporte_mensagens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamado_id uuid NOT NULL REFERENCES public.suporte_chamados(id) ON DELETE CASCADE,
  autor      text NOT NULL CHECK (autor IN ('anfitriao', 'equipe', 'agente')),
  autor_id   uuid,
  texto      text NOT NULL CHECK (length(btrim(texto)) BETWEEN 1 AND 4000),
  anexos     jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(anexos) = 'array' AND jsonb_array_length(anexos) <= 5),
  criado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_suporte_msg ON public.suporte_mensagens (chamado_id, criado_em);

CREATE TABLE IF NOT EXISTS public.suporte_agente_acessos (
  token_hash text PRIMARY KEY,
  chamado_id uuid NOT NULL REFERENCES public.suporte_chamados(id) ON DELETE CASCADE,
  expira_em  timestamptz NOT NULL
);

ALTER TABLE public.suporte_chamados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suporte_mensagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suporte_agente_acessos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS suporte_chamados_le ON public.suporte_chamados;
CREATE POLICY suporte_chamados_le ON public.suporte_chamados FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS suporte_mensagens_le ON public.suporte_mensagens;
CREATE POLICY suporte_mensagens_le ON public.suporte_mensagens FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.suporte_chamados c WHERE c.id = chamado_id AND (c.owner_id = auth.uid() OR public.is_admin())));
REVOKE ALL ON public.suporte_chamados, public.suporte_mensagens, public.suporte_agente_acessos FROM anon, authenticated;
GRANT SELECT ON public.suporte_chamados, public.suporte_mensagens TO authenticated;
GRANT ALL ON public.suporte_chamados, public.suporte_mensagens, public.suporte_agente_acessos TO service_role;

-- Anexo: pasta = id do anfitrião dono do chamado.
DROP POLICY IF EXISTS suporte_anexos_envia ON storage.objects;
CREATE POLICY suporte_anexos_envia ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'suporte-anexos' AND (public.is_admin()
    OR ((storage.foldername(name))[1] = auth.uid()::text AND public.has_role(auth.uid(), 'owner'))));
DROP POLICY IF EXISTS suporte_anexos_le ON storage.objects;
CREATE POLICY suporte_anexos_le ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'suporte-anexos' AND (public.is_admin() OR (storage.foldername(name))[1] = auth.uid()::text));

-- Grava a mensagem, muda o status e avisa o outro lado por e-mail.
CREATE OR REPLACE FUNCTION public.suporte_gravar(_chamado uuid, _autor text, _texto text, _anexos jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; m uuid; a jsonb; d record;
BEGIN
  SELECT * INTO c FROM public.suporte_chamados WHERE id = _chamado FOR UPDATE;
  IF jsonb_typeof(COALESCE(_anexos, '[]')) <> 'array' THEN RAISE EXCEPTION 'Anexo invalido' USING ERRCODE = '22023'; END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(COALESCE(_anexos, '[]')) LOOP
    IF jsonb_typeof(a) <> 'string' OR (a #>> '{}') NOT LIKE c.owner_id::text || '/%' OR (a #>> '{}') LIKE '%..%' THEN
      RAISE EXCEPTION 'Anexo invalido' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.suporte_mensagens WHERE chamado_id = _chamado AND criado_em > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'Muitas mensagens' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.suporte_mensagens (chamado_id, autor, autor_id, texto, anexos)
  VALUES (_chamado, _autor, auth.uid(), btrim(_texto), COALESCE(_anexos, '[]')) RETURNING id INTO m;
  UPDATE public.suporte_chamados SET atualizado_em = now(), status = CASE WHEN _autor = 'anfitriao' THEN 'aberto' ELSE 'respondido' END WHERE id = _chamado;

  FOR d IN SELECT p.user_id, p.email FROM public.profiles p WHERE p.email IS NOT NULL AND CASE WHEN _autor = 'anfitriao'
      THEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role = 'admin') ELSE p.user_id = c.owner_id END LOOP
    PERFORM public.enqueue_notification('email', CASE WHEN _autor = 'anfitriao' THEN 'suporte-novo' ELSE 'suporte-resposta' END,
      jsonb_build_object('assunto', c.assunto, 'texto', left(btrim(_texto), 500), 'chamado_id', c.id),
      d.email, NULL, d.user_id, 'suporte:' || m::text || ':' || d.user_id::text, 'pt', 'suporte_chamados', c.id::text);
  END LOOP;
  RETURN m;
END $$;

CREATE OR REPLACE FUNCTION public.suporte_abrir(_assunto text, _texto text, _property_id uuid DEFAULT NULL, _anexos jsonb DEFAULT '[]')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'owner') THEN RAISE EXCEPTION 'So anfitriao abre chamado' USING ERRCODE = '42501'; END IF;
  IF _property_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.properties WHERE id = _property_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Imovel nao encontrado' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('suporte:' || auth.uid()::text, 0));
  IF (SELECT count(*) FROM public.suporte_chamados WHERE owner_id = auth.uid() AND status <> 'resolvido') >= 20 THEN
    RAISE EXCEPTION 'Muitos chamados abertos' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.suporte_chamados (owner_id, property_id, assunto) VALUES (auth.uid(), _property_id, btrim(_assunto)) RETURNING id INTO r;
  PERFORM public.suporte_gravar(r, 'anfitriao', _texto, _anexos);
  RETURN r;
END $$;

-- Quem é dono do chamado escreve como anfitrião, mesmo que também seja admin.
CREATE OR REPLACE FUNCTION public.suporte_responder(_chamado uuid, _texto text, _anexos jsonb DEFAULT '[]', _como_equipe boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _como_equipe AND public.is_admin() THEN
    IF NOT EXISTS (SELECT 1 FROM public.suporte_chamados WHERE id = _chamado) THEN RAISE EXCEPTION 'Chamado nao encontrado' USING ERRCODE = '42501'; END IF;
    RETURN public.suporte_gravar(_chamado, 'equipe', _texto, _anexos);
  END IF;
  IF _como_equipe OR NOT EXISTS (SELECT 1 FROM public.suporte_chamados WHERE id = _chamado AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Chamado nao encontrado' USING ERRCODE = '42501';
  END IF;
  RETURN public.suporte_gravar(_chamado, 'anfitriao', _texto, _anexos);
END $$;

CREATE OR REPLACE FUNCTION public.suporte_status(_chamado uuid, _status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _status NOT IN ('aberto', 'resolvido') THEN RAISE EXCEPTION 'Status invalido' USING ERRCODE = '22023'; END IF;
  UPDATE public.suporte_chamados SET status = _status, atualizado_em = now()
   WHERE id = _chamado AND (owner_id = auth.uid() OR public.is_admin());
  IF NOT FOUND THEN RAISE EXCEPTION 'Chamado nao encontrado' USING ERRCODE = '42501'; END IF;
END $$;

-- ---- entrada do agente ------------------------------------------------------
-- O servidor cria o token ao acionar o agente; o agente só tem o token.
CREATE OR REPLACE FUNCTION public.suporte_agente_token(_chamado uuid, _minutos int DEFAULT 30)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := public.generate_token(32);
BEGIN
  DELETE FROM public.suporte_agente_acessos WHERE expira_em < now();
  INSERT INTO public.suporte_agente_acessos VALUES (public.hash_token(t), _chamado, now() + make_interval(mins => LEAST(GREATEST(_minutos, 1), 120)));
  RETURN t;
END $$;

-- Só dados do anfitrião daquele chamado; sem ai_config, ai_prompt, credenciais nem hóspedes.
CREATE OR REPLACE FUNCTION public.suporte_agente_contexto(_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'chamado', jsonb_build_object('assunto', c.assunto, 'status', c.status, 'criado_em', c.criado_em, 'property_id', c.property_id),
    'anfitriao', (SELECT jsonb_build_object('nome', p.full_name) FROM public.profiles p WHERE p.user_id = c.owner_id),
    'imoveis', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.name, 'checkin_time', p.checkin_time, 'checkout_time', p.checkout_time,
        'calendarios', (SELECT COALESCE(jsonb_agg(jsonb_build_object('canal', s.provider, 'ultimo_sucesso', s.last_success_at, 'falhas_seguidas', s.consecutive_fails)), '[]')
                          FROM public.property_ical_sources s WHERE s.property_id = p.id AND s.active)))
      FROM public.properties p WHERE p.owner_id = c.owner_id AND p.archived_at IS NULL), '[]'),
    'mensagens', COALESCE((SELECT jsonb_agg(jsonb_build_object('autor', m.autor, 'texto', m.texto, 'criado_em', m.criado_em) ORDER BY m.criado_em)
      FROM public.suporte_mensagens m WHERE m.chamado_id = c.id), '[]'))
  FROM public.suporte_agente_acessos a JOIN public.suporte_chamados c ON c.id = a.chamado_id
  WHERE a.token_hash = public.hash_token(_token) AND a.expira_em > now()
$$;

CREATE OR REPLACE FUNCTION public.suporte_agente_responder(_token text, _texto text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c uuid;
BEGIN
  SELECT chamado_id INTO c FROM public.suporte_agente_acessos WHERE token_hash = public.hash_token(_token) AND expira_em > now();
  IF c IS NULL THEN RAISE EXCEPTION 'Acesso invalido ou vencido' USING ERRCODE = '42501'; END IF;
  RETURN public.suporte_gravar(c, 'agente', _texto, '[]');
END $$;

REVOKE ALL ON FUNCTION public.suporte_gravar(uuid, text, text, jsonb), public.suporte_agente_token(uuid, int),
  public.suporte_agente_contexto(text), public.suporte_agente_responder(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.suporte_agente_token(uuid, int), public.suporte_agente_contexto(text), public.suporte_agente_responder(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.suporte_abrir(text, text, uuid, jsonb), public.suporte_responder(uuid, text, jsonb, boolean), public.suporte_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suporte_abrir(text, text, uuid, jsonb), public.suporte_responder(uuid, text, jsonb, boolean), public.suporte_status(uuid, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
