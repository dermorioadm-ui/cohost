-- =============================================================================
-- 0063 — Envio à portaria (Kiper) pelo Postgres, via pg_net
-- =============================================================================
-- Desde ~25/11/2026 a Kiper responde 403 (nginx) a chamadas vindas do IP de
-- saída das Edge Functions do Supabase, e 200/201 às vindas do banco (pg_net).
-- Provado em 30/11 com o mesmo GET /Mobile/Profiles, mesma credencial, mesmo
-- minuto. O job-porter-sync (Edge Function) deixou de funcionar; esta migração
-- move o ENVIO para o banco, com as mesmas regras do job.
--
-- pg_net é assíncrono: porter_tick() envia os pendentes e, na rodada seguinte,
-- lê as respostas em net._http_response e atualiza a fila.
--
-- Volta atrás: SELECT cron.unschedule('porter-sync-pg');
--              SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname='porter-sync'), active := true);
-- =============================================================================

CREATE TABLE IF NOT EXISTS private.porter_pg_requests (
  request_id      bigint PRIMARY KEY,
  registration_id uuid NOT NULL,
  with_phone      boolean NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION private.porter_phone(_e164 text, _ddi text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  d text; decl text; loc text;
BEGIN
  IF _e164 IS NULL OR _e164 = '' THEN RETURN ''; END IF;
  d    := regexp_replace(_e164, '\D', '', 'g');
  decl := regexp_replace(coalesce(_ddi, ''), '\D', '', 'g');
  IF decl <> '' AND d LIKE decl || '%' THEN
    loc := substr(d, length(decl) + 1);
    IF decl = '55' AND length(loc) >= 10 THEN
      RETURN '+55 ' || substr(loc, 1, 2) || ' ' || substr(loc, 3, length(loc) - 6) || ' ' || right(loc, 4);
    END IF;
    RETURN '+' || decl || ' ' || loc;
  END IF;
  IF d LIKE '55%' AND length(d) >= 12 THEN
    loc := substr(d, 3);
    RETURN '+55 ' || substr(loc, 1, 2) || ' ' || substr(loc, 3, 5) || ' ' || substr(loc, 8);
  END IF;
  IF length(d) IN (10, 11) THEN
    RETURN '+55 ' || substr(d, 1, 2) || ' ' || substr(d, 3, length(d) - 6) || ' ' || right(d, 4);
  END IF;
  RETURN '+' || d;
END $fn$;

CREATE OR REPLACE FUNCTION private.porter_permissions()
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $fn$
  SELECT '[
   {"fieldName":"manageContactMean","profilePermissionId":163,"allowsEdit":true,"name":"Gerenciar meio de contato","label":null,"applicationFeatureId":44,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":null,"ableToWrite":false},
   {"fieldName":"locker","profilePermissionId":89,"allowsEdit":true,"name":"Encomendas","label":"Encomendas","applicationFeatureId":28,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":false,"ableToWrite":false},
   {"fieldName":"virtualOpenDoor","profilePermissionId":113,"allowsEdit":true,"name":"Abertura de acessos via internet","label":"Abertura de acessos via internet","applicationFeatureId":29,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":true,"ableToWrite":false},
   {"fieldName":"mural","profilePermissionId":3,"allowsEdit":true,"name":"Mural","label":"Mural","applicationFeatureId":3,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":false,"ableToWrite":false},
   {"fieldName":"cameras","profilePermissionId":5,"allowsEdit":true,"name":"Câmeras","label":"Câmeras","applicationFeatureId":5,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":false,"ableToWrite":false},
   {"fieldName":"accessTimeline","profilePermissionId":4,"allowsEdit":true,"name":"Push e Timeline de acesso","label":"Timeline de Acesso","applicationFeatureId":4,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":false,"ableToWrite":false},
   {"fieldName":"invitations","profilePermissionId":2,"allowsEdit":true,"name":"Convites","label":"Convites","applicationFeatureId":2,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":null,"ableToWrite":false},
   {"fieldName":"users","profilePermissionId":1,"allowsEdit":true,"name":"Usuários","label":"Usuários","applicationFeatureId":1,"ableToReadIsUpdated":true,"ableToWriteIsUpdated":true,"ableToRead":false,"ableToWrite":false}
  ]'::jsonb
$fn$;

-- Envia (assíncrono) um cadastro à Kiper. Devolve o id da requisição pg_net.
CREATE OR REPLACE FUNCTION private.porter_post(_reg_id uuid, _with_phone boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private, net, extensions AS $fn$
DECLARE
  r record; a record; p record; body jsonb; hdr jsonb; rid bigint; ph text;
BEGIN
  SELECT * INTO r FROM public.porter_registrations WHERE id = _reg_id;
  SELECT * INTO a FROM public.porter_accounts WHERE property_id = r.property_id AND active;
  SELECT full_name, email, phone_e164, phone_ddi INTO p FROM public.guest_people WHERE id = r.person_id;
  ph := private.porter_phone(p.phone_e164, p.phone_ddi);
  body := jsonb_build_object(
    'name', p.full_name, 'email', p.email, 'accessibilityTime', 3,
    'profileId', coalesce(a.porter_profile_id, 16),
    'bookingTime', jsonb_build_object(
      'initDate', to_char(r.access_from AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
      'endDate',  to_char(r.access_until AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"')),
    'allowedAccesses', '[]'::jsonb,
    'permissions', private.porter_permissions());
  IF _with_phone AND ph <> '' THEN body := body || jsonb_build_object('phone', ph); END IF;
  hdr := jsonb_build_object(
    'Content-Type', 'application/json', 'Accept', 'application/json, text/plain, */*', 'Accept-Language', 'pt-br',
    'token', a.porter_token, 'x-auth-token', a.porter_token, 'applicationkey', a.porter_application_key,
    'condominiumpersoncontextid', a.porter_condo_person_context_id, 'userpartnercontextid', a.porter_user_partner_context_id,
    'usercontextid', a.porter_user_context_id, 'accountlocalid', a.porter_account_local_id, 'accessid', a.porter_account_local_id,
    'condominiumgmt', coalesce(a.porter_condominium_gmt, '-3'), 'otp', public.porter_totp(a.porter_totp_secret),
    'appname', 'porter', 'appos', 'ios', 'appversion', '6.17.5', 'apposversion', '26.5',
    'appdeviceid', coalesce(a.porter_app_device_id, ''),
    'user-agent', 'Porter/1372 CFNetwork/3860.600.12 Darwin/25.5.0', 'x-datadog-tracked-by', 'react-native',
    'timezone', 'America/Sao_Paulo', 'datetime', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'));
  SELECT net.http_post(
    url := 'https://api.cloud.kiper.com.br/Mobile/InsertDwellerFromMobile?token=' || a.porter_token,
    body := body, headers := hdr, timeout_milliseconds := 20000) INTO rid;
  INSERT INTO private.porter_pg_requests (request_id, registration_id, with_phone) VALUES (rid, _reg_id, _with_phone);
  RETURN rid;
END $fn$;

CREATE OR REPLACE FUNCTION private.porter_tick()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private, net, extensions AS $fn$
DECLARE
  q record; r record; a record; resp record; same text; motivo text;
  sent int := 0; done int := 0; att int;
BEGIN
  -- 1) Lê respostas das requisições enviadas antes.
  FOR q IN SELECT * FROM private.porter_pg_requests ORDER BY created_at LOOP
    SELECT * INTO resp FROM net._http_response WHERE id = q.request_id;
    IF NOT FOUND THEN
      IF q.created_at < now() - interval '5 minutes' THEN  -- sem resposta: conta como falha de rede
        SELECT * INTO r FROM public.porter_registrations WHERE id = q.registration_id;
        att := r.attempts + 1;
        UPDATE public.porter_registrations
           SET status = CASE WHEN att >= 4 THEN 'failed' ELSE 'pending' END::public.porter_sync_status,
               attempts = att, response_body = 'Sem resposta da portaria em 5 minutos'
         WHERE id = r.id;
        DELETE FROM private.porter_pg_requests WHERE request_id = q.request_id;
      END IF;
      CONTINUE;
    END IF;

    SELECT * INTO r FROM public.porter_registrations WHERE id = q.registration_id;
    SELECT * INTO a FROM public.porter_accounts WHERE property_id = r.property_id AND active;
    DELETE FROM private.porter_pg_requests WHERE request_id = q.request_id;
    done := done + 1;
    att := r.attempts + 1;

    IF resp.status_code BETWEEN 200 AND 299 THEN
      UPDATE public.porter_registrations SET status = 'registered', attempts = att,
        response_status = resp.status_code, response_body = left(coalesce(resp.content, ''), 2000) WHERE id = r.id;
      UPDATE public.porter_accounts SET last_ok_at = now(), last_error = NULL WHERE id = a.id;

    ELSIF resp.status_code = 400 AND coalesce(resp.content, '') ~* 'possui cadastro' THEN
      SELECT g2.full_name INTO same FROM public.guest_people g2
        JOIN public.guest_people g1 ON g1.id = r.person_id
       WHERE g2.registration_id = r.registration_id AND g2.email = g1.email AND g2.id <> g1.id
       ORDER BY g2.is_primary DESC LIMIT 1;
      motivo := CASE WHEN same IS NOT NULL
        THEN 'Mesmo e-mail de ' || same || ': a portaria entende que é a mesma pessoa e não criou o acesso. Cadastre pelo app da portaria com outro e-mail.'
        ELSE 'A portaria já tinha um cadastro desta pessoa no apartamento (estadia anterior ou morador) e não aplicou o horário desta estadia. Confira o acesso pelo app da portaria.' END;
      UPDATE public.porter_registrations SET status = 'failed', attempts = att,
        response_status = resp.status_code, response_body = motivo WHERE id = r.id;
      UPDATE public.porter_accounts SET last_ok_at = now(), last_error = NULL WHERE id = a.id;

    ELSIF q.with_phone AND coalesce(resp.content, '') ~* '(telefone[^"]*(vinculado|cadastro)|"specificities"\s*:\s*"phone")' THEN
      PERFORM private.porter_post(r.id, false);   -- refaz sem telefone, sem gastar tentativa
      sent := sent + 1;

    ELSE
      UPDATE public.porter_registrations
         SET status = CASE WHEN att >= 4 THEN 'failed' ELSE 'pending' END::public.porter_sync_status,
             attempts = att, response_status = resp.status_code,
             response_body = left(coalesce(resp.content, resp.error_msg, ''), 2000) WHERE id = r.id;
      UPDATE public.porter_accounts SET last_error = 'HTTP ' || coalesce(resp.status_code::text, '?') || ': ' || left(coalesce(resp.content, resp.error_msg, ''), 300) WHERE id = a.id;
    END IF;
  END LOOP;

  -- 2) Envia os pendentes que não têm requisição em voo.
  FOR r IN
    SELECT pr.* FROM public.porter_registrations pr
     WHERE pr.status = 'pending' AND pr.attempts < 4
       AND NOT EXISTS (SELECT 1 FROM private.porter_pg_requests x WHERE x.registration_id = pr.id)
     ORDER BY pr.created_at LIMIT 20
  LOOP
    SELECT * INTO a FROM public.porter_accounts WHERE property_id = r.property_id AND active;
    IF NOT FOUND THEN
      UPDATE public.porter_registrations SET status = 'no_integration', response_body = 'Portaria não configurada para este imóvel' WHERE id = r.id;
    ELSIF a.porter_totp_secret IS NULL THEN
      UPDATE public.porter_registrations SET status = 'no_integration',
        response_body = 'Portaria conectada sem o código de acesso (TOTP). Reconecte o imóvel capturando o keyHash do login.' WHERE id = r.id;
    ELSIF NOT EXISTS (SELECT 1 FROM public.guest_people WHERE id = r.person_id) THEN
      UPDATE public.porter_registrations SET status = 'failed', response_body = 'Hóspede não encontrado' WHERE id = r.id;
    ELSE
      PERFORM private.porter_post(r.id, true);
      sent := sent + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('sent', sent, 'collected', done);
END $fn$;

REVOKE ALL ON FUNCTION private.porter_post(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.porter_tick() FROM PUBLIC;
REVOKE ALL ON TABLE private.porter_pg_requests FROM PUBLIC;

-- Agendamento (idempotente: em producao o job ja existe e este bloco nao muda nada).
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'porter-sync-pg') THEN
    PERFORM cron.schedule('porter-sync-pg', '* * * * *', 'select private.porter_tick();');
  END IF;
  -- o job antigo (Edge Function) fica desligado: a Kiper bloqueia o IP das funcoes.
  UPDATE cron.job SET active = false WHERE jobname = 'porter-sync' AND active;
END $cron$;
