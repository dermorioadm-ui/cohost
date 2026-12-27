-- =============================================================================
-- 0067 — Termo do hóspede 4.0 (cláusula de itens quebrados) — nasce INATIVA
-- =============================================================================
-- Acrescenta a cláusula 9, "Itens quebrados ou com defeito na chegada", e renumera
-- as três últimas (identidade 10, foro 11, assinatura 12). O resto é o texto da
-- 3.0 vigente, copiado por SQL (nenhuma cláusula é reescrita aqui).
--
-- INATIVA DE PROPÓSITO. Só ativar quando as duas coisas forem verdade:
--   (1) a tela "Cheguei / relatar item" está no ar (frontend + função guest-itens);
--   (2) o Paulo aprovou o texto abaixo (sugere-se revisão do jurídico; os textos em
--       EN/ES são tradução minha, não revisada).
-- Ativar antes disso faria o hóspede assinar uma obrigação para a qual a tela
-- ainda não existe (mesmo cuidado da 0048).
--
-- Para ATIVAR (um comando, numa transação):
--   BEGIN;
--   UPDATE public.term_versions SET active = false
--    WHERE kind = 'cadastro_hospede' AND version = '3.0';
--   UPDATE public.term_versions SET active = true
--    WHERE kind = 'cadastro_hospede' AND version = '4.0';
--   COMMIT;
-- Para VOLTAR: o mesmo, trocando 3.0 e 4.0. Cadastros já assinados não mudam.
-- Contratos próprios de imóvel (0065) NÃO recebem a cláusula sozinhos: o anfitrião
-- a inclui ao editar (ela aparecerá nas cláusulas do padrão ao criar um rascunho novo).
-- =============================================================================

INSERT INTO public.term_versions (kind, locale, version, title, body, active)
SELECT v.kind, v.locale, '4.0', v.title,
  CASE v.locale
    WHEN 'pt' THEN
      replace(replace(replace(v.body,
        E'\n\n11. ASSINATURA',                E'\n\n12. ASSINATURA'),
        E'\n\n10. LEI APLICÁVEL E FORO',      E'\n\n11. LEI APLICÁVEL E FORO'),
        E'\n\n9. CONFIRMAÇÃO DE IDENTIDADE',
        E'\n\n9. ITENS QUEBRADOS OU COM DEFEITO NA CHEGADA\n'
        'Comprometo-me a comunicar ao anfitrião, pelo link do hóspede, qualquer item quebrado, danificado ou com defeito que eu encontre no imóvel, informando o item, a descrição e, se possível, fotos, em até 2 (duas) horas contadas do toque no botão "Cheguei" ou, se eu não o usar, do horário previsto do check-in.\n\n'
        'Estou ciente de que o horário do relato é registrado pelo sistema, de que relatos feitos depois desse prazo são aceitos e ficam marcados como "fora do prazo", e de que o que não for comunicado no prazo poderá ser considerado como ocorrido durante a minha estadia, ressalvado o meu direito de demonstrar o contrário.'
        || E'\n\n10. CONFIRMAÇÃO DE IDENTIDADE')
    WHEN 'en' THEN
      replace(replace(replace(v.body,
        E'\n\n11. SIGNATURE',                 E'\n\n12. SIGNATURE'),
        E'\n\n10. GOVERNING LAW AND JURISDICTION', E'\n\n11. GOVERNING LAW AND JURISDICTION'),
        E'\n\n9. IDENTITY CONFIRMATION',
        E'\n\n9. BROKEN OR DEFECTIVE ITEMS ON ARRIVAL\n'
        'I undertake to tell the host, through the guest link, about any broken, damaged or defective item I find in the property, stating the item, a description and, if possible, photos, within 2 (two) hours of tapping the "I have arrived" button or, if I do not use it, of the scheduled check-in time.\n\n'
        'I understand that the time of the report is recorded by the system, that reports made after this period are accepted and marked "late", and that anything not reported in time may be considered to have occurred during my stay, without prejudice to my right to show otherwise.'
        || E'\n\n10. IDENTITY CONFIRMATION')
    WHEN 'es' THEN
      replace(replace(replace(v.body,
        E'\n\n11. FIRMA',                     E'\n\n12. FIRMA'),
        E'\n\n10. LEY APLICABLE Y FUERO',     E'\n\n11. LEY APLICABLE Y FUERO'),
        E'\n\n9. CONFIRMACIÓN DE IDENTIDAD',
        E'\n\n9. ARTÍCULOS ROTOS O CON DEFECTO A LA LLEGADA\n'
        'Me comprometo a comunicar al anfitrión, mediante el enlace del huésped, cualquier artículo roto, dañado o con defecto que encuentre en el inmueble, indicando el artículo, la descripción y, si es posible, fotos, dentro de 2 (dos) horas contadas desde que toque el botón "Llegué" o, si no lo uso, desde la hora prevista del check-in.\n\n'
        'Soy consciente de que la hora del aviso la registra el sistema, de que los avisos hechos después de ese plazo se aceptan y quedan marcados como "fuera de plazo", y de que lo que no se comunique a tiempo podrá considerarse ocurrido durante mi estancia, sin perjuicio de mi derecho a demostrar lo contrario.'
        || E'\n\n10. CONFIRMACIÓN DE IDENTIDAD')
  END,
  false
FROM public.term_versions v
WHERE v.kind = 'cadastro_hospede' AND v.version = '3.0' AND v.locale IN ('pt', 'en', 'es')
ON CONFLICT (kind, version, locale) DO NOTHING;

-- Conferência: cada idioma ganhou a cláusula e nenhum ficou ativo.
DO $$
BEGIN
  IF (SELECT count(*) FROM public.term_versions
       WHERE kind = 'cadastro_hospede' AND version = '4.0' AND NOT active
         AND body ~ E'\n9\\. [A-ZÁÉÍÓÚÂÊÔÃÕÇ ]+\n' AND body ~ E'\n12\\. ') <> 3 THEN
    RAISE EXCEPTION '0067: termo 4.0 nao ficou com as 3 versoes de idioma completas';
  END IF;
END $$;
