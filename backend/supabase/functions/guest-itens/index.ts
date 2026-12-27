import { errors, handler, json, readJson } from "../_shared/lib/http.ts";
import { admin } from "../_shared/lib/db.ts";
import { env } from "../_shared/lib/env.ts";
import {
  MAX_CORPO_BYTES, caminhoDaFoto, dataHoraBR, fotoDoDataUrl, validarRelato,
} from "../_shared/lib/itens.ts";

/**
 * "Cheguei" e relato de item quebrado, pelo link do hóspede.
 *
 * Autorização: `x-guest-token` (o mesmo do chat e do checkout), resolvido por
 * resolve_guest_session. O hóspede nunca fala direto com o banco nem com o bucket.
 * Quem decide horário é o SERVIDOR: nada do que vem do cliente entra no prazo.
 *
 * Corpo: { acao: "estado" } | { acao: "cheguei" } | { acao: "relatar", item, descricao, fotos[] }
 * Fotos: data URLs jpeg/png/webp (o app já reduz para ~1600px). O tipo é conferido
 * pelos bytes, não pelo texto declarado.
 */

export default handler(async (req) => {
  if (req.method !== "POST") throw errors.invalid("Use POST");

  const token = req.headers.get("x-guest-token")?.trim();
  if (!token) throw errors.unauthorized("Sessão do hóspede ausente");

  const tamanho = Number(req.headers.get("content-length") ?? 0);
  if (tamanho > MAX_CORPO_BYTES) throw errors.invalid("As fotos ficaram grandes demais. Envie menos fotos.");

  const body = await readJson<Record<string, unknown>>(req);

  const db = admin();
  const { data: resolved } = await db.rpc("resolve_guest_session", { _token: token });
  const sessao = Array.isArray(resolved) ? resolved[0] : resolved;
  if (!sessao) throw errors.unauthorized("Sessão expirada. Faça o cadastro novamente.");
  if (!sessao.registration_id) throw errors.notFound("Estadia não encontrada");

  const registrationId: string = sessao.registration_id;
  const propertyId: string = sessao.property_id;

  // ---- estado: o que a tela precisa para mostrar o prazo ---------------------
  const estado = async () => {
    const { data: pz } = await db.rpc("item_prazo", { _registration_id: registrationId });
    const prazo = Array.isArray(pz) ? pz[0] : pz;
    const { data: itens } = await db
      .from("itens_quebrados")
      .select("id, item, reportado_em, fora_do_prazo")
      .eq("registration_id", registrationId)
      .order("reportado_em", { ascending: false })
      .limit(20);
    return {
      chegada_em: prazo?.chegada_em ?? null,
      previsto_em: prazo?.previsto_em ?? null,
      limite_em: prazo?.limite_em ?? null,
      base: prazo?.base ?? null,
      agora: new Date().toISOString(),
      itens: itens ?? [],
    };
  };

  switch (body.acao) {
    case "estado":
      return json({ ok: true, ...(await estado()) });

    case "cheguei": {
      const { data, error } = await db.rpc("guest_chegada", { _registration_id: registrationId });
      if (error) {
        if (error.code === "22023") {
          throw errors.invalid("O botão Cheguei fica disponível a partir do dia do check-in.");
        }
        console.error("guest_chegada falhou:", error.message);
        throw errors.upstream("Não consegui registrar sua chegada. Tente de novo.");
      }
      return json({ ok: true, ...(data as Record<string, unknown>) });
    }

    case "relatar": {
      const v = validarRelato(body);
      if ("erro" in v) throw errors.invalid(v.erro);

      const fotos = v.fotos.map((f) => fotoDoDataUrl(f));
      if (fotos.some((f) => f === null)) {
        throw errors.invalid("Uma das fotos não é uma imagem válida (JPG, PNG ou WebP, até 5 MB).");
      }

      const relatoId = crypto.randomUUID();
      const caminhos: string[] = [];
      const limpar = async () => {
        if (caminhos.length) await db.storage.from("itens-quebrados").remove(caminhos);
      };

      for (const [i, f] of fotos.entries()) {
        const caminho = caminhoDaFoto(propertyId, relatoId, i + 1, f!.mime);
        const up = await db.storage
          .from("itens-quebrados")
          .upload(caminho, f!.bytes, { contentType: f!.mime, upsert: false });
        if (up.error) {
          console.error("Falha ao guardar foto do relato:", up.error.message);
          await limpar();
          throw errors.upstream("Não consegui guardar as fotos. Tente de novo.");
        }
        caminhos.push(caminho);
      }

      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
      const { data, error } = await db.rpc("item_quebrado_registrar", {
        _id: relatoId,
        _registration_id: registrationId,
        _item: v.item,
        _descricao: v.descricao,
        _fotos: caminhos,
        _ip: ip,
      });
      if (error) {
        await limpar();
        if (error.code === "54000") throw errors.rateLimited("Limite de relatos desta estadia atingido. Fale com o anfitrião.");
        console.error("item_quebrado_registrar falhou:", error.message);
        throw errors.upstream("Não consegui registrar o relato. Tente de novo.");
      }

      const r = data as {
        reportado_em: string; fora_do_prazo: boolean; prazo_limite: string; base: string; guest_name: string;
      };

      // Avisa o anfitrião. Falha aqui NÃO desfaz o relato (ele já está gravado e
      // aparece na tela do anfitrião); fica no log.
      try {
        const { data: imovel } = await db
          .from("properties").select("name, owner_id").eq("id", propertyId).maybeSingle();
        const { data: dono } = imovel
          ? await db.from("profiles").select("email, locale").eq("user_id", imovel.owner_id).maybeSingle()
          : { data: null };
        if (dono?.email) {
          const tz = env.timezone();
          await db.rpc("enqueue_notification", {
            _channel: "email",
            _template: "item-quebrado",
            _payload: {
              property_name: imovel!.name,
              guest_name: r.guest_name,
              item: v.item,
              descricao: v.descricao,
              fotos: caminhos.length,
              reportado_em: dataHoraBR(r.reportado_em, tz),
              fora_do_prazo: r.fora_do_prazo,
              prazo_limite: dataHoraBR(r.prazo_limite, tz),
              prazo_base: r.base,
              app_url: `${env.appBaseUrl()}/calendario`,
            },
            _to_email: dono.email,
            _to_user_id: imovel!.owner_id,
            _idempotency_key: `item-quebrado:${relatoId}`,
            _locale: dono.locale ?? "pt",
            _entity: "itens_quebrados",
            _entity_id: relatoId,
          });
        }
      } catch (e) {
        console.error("Aviso do item quebrado falhou:", e instanceof Error ? e.message : e);
      }

      return json({
        ok: true,
        id: relatoId,
        reportado_em: r.reportado_em,
        fora_do_prazo: r.fora_do_prazo,
        prazo_limite: r.prazo_limite,
        fotos: caminhos.length,
      });
    }

    default:
      throw errors.invalid("Ação inválida");
  }
});
