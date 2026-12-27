import { errors, handler, json, readJson } from "../_shared/lib/http.ts";
import { admin } from "../_shared/lib/db.ts";

/**
 * Porta do agente de suporte (o agente em si vem depois).
 *
 * Quem aciona o agente gera um token com suporte_agente_token(chamado). Ele vale
 * para UM chamado e vence sozinho: não há parâmetro de anfitrião para trocar.
 * Header x-suporte-token. Corpo: { acao: "contexto" } | { acao: "responder", texto }
 */
export default handler(async (req) => {
  if (req.method !== "POST") throw errors.invalid("Use POST");
  const token = req.headers.get("x-suporte-token")?.trim();
  if (!token) throw errors.unauthorized("Token ausente");
  const body = await readJson<{ acao?: string; texto?: string }>(req);
  const db = admin();

  if (body.acao === "contexto") {
    const { data, error } = await db.rpc("suporte_agente_contexto", { _token: token });
    if (error) throw errors.upstream("Não consegui ler o chamado");
    if (!data) throw errors.unauthorized("Token inválido ou vencido");
    return json(data);
  }
  if (body.acao === "responder") {
    const texto = (body.texto ?? "").trim();
    if (!texto || texto.length > 4000) throw errors.invalid("A resposta precisa ter de 1 a 4000 letras");
    const { data, error } = await db.rpc("suporte_agente_responder", { _token: token, _texto: texto });
    if (error?.code === "42501") throw errors.unauthorized("Token inválido ou vencido");
    if (error) throw errors.upstream("Não consegui responder");
    return json({ ok: true, id: data });
  }
  throw errors.invalid("Ação inválida");
});
