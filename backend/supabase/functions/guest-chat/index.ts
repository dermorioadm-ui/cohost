import { corsHeaders, errors, handler, readJson } from "../_shared/lib/http.ts";
import { admin } from "../_shared/lib/db.ts";
import { chatProvider, toSSE } from "../_shared/lib/ai.ts";
import { type Contexto, montarPrompt } from "../_shared/lib/assistente.ts";

/**
 * Assistente do hóspede — 24h, em português, inglês ou espanhol.
 *
 * Autorização: header `x-guest-token`, devolvido pelo guest-register.
 * O token é resolvido por resolve_guest_session() (SECURITY DEFINER); o
 * hóspede nunca fala direto com o banco. É isso que fecha o vazamento do
 * backend antigo, onde qualquer um com a chave pública lia todas as conversas
 * de todos os imóveis — incluindo senha de fechadura e Wi-Fi.
 */

const MAX_MESSAGE_CHARS = 2000;
const MAX_MESSAGES_PER_SESSION = 200;

export default handler(async (req) => {
  if (req.method !== "POST") throw errors.invalid("Use POST");

  const token = req.headers.get("x-guest-token")?.trim();
  if (!token) throw errors.unauthorized("Sessão do hóspede ausente");

  const { message } = await readJson<{ message?: string }>(req);
  const text = (message ?? "").trim();
  if (!text) throw errors.invalid("Mensagem vazia");
  if (text.length > MAX_MESSAGE_CHARS) {
    throw errors.invalid(`Mensagem muito longa (máx. ${MAX_MESSAGE_CHARS} caracteres)`);
  }

  const db = admin();

  const { data: resolved } = await db.rpc("resolve_guest_session", { _token: token });
  const session = Array.isArray(resolved) ? resolved[0] : resolved;
  if (!session) throw errors.unauthorized("Sessão expirada. Faça o cadastro novamente.");

  const { data: property } = await db
    .from("properties")
    .select("ai_enabled, owner_id")
    .eq("id", session.property_id)
    .maybeSingle();

  if (!property) throw errors.notFound("Imóvel não encontrado");
  if (!property.ai_enabled) {
    throw errors.forbidden("O atendimento automático está desativado para este imóvel.");
  }

  const { data: subActive } = await db.rpc("subscription_is_active", {
    _user_id: property.owner_id,
  });
  if (!subActive) {
    throw errors.forbidden("Atendimento temporariamente indisponível. Fale com o anfitrião.");
  }

  const { data: sessionRow } = await db
    .from("guest_sessions")
    .select("message_count")
    .eq("id", session.session_id)
    .maybeSingle();

  if ((sessionRow?.message_count ?? 0) >= MAX_MESSAGES_PER_SESSION) {
    throw errors.rateLimited("Limite de mensagens desta estadia atingido.");
  }

  // ---- monta o prompt ------------------------------------------------------
  // Mesmo contexto do WhatsApp: a senha só entra perto do check-in.
  const { data: contexto, error: ctxErro } = await db.rpc("assistente_contexto", { _session: session.session_id });
  if (ctxErro || !contexto) throw errors.upstream("Assistente indisponível no momento.");
  const c = contexto as Contexto;

  // Grava a pergunta antes de chamar o modelo: se a geração falhar no meio,
  // a conversa continua coerente na próxima tentativa.
  await db.from("guest_messages").insert({
    session_id: session.session_id,
    role: "user",
    autor: "hospede",
    content: text,
  });

  // ---- gera --------------------------------------------------------------
  const provider = chatProvider();
  const { stream, collected } = toSSE(provider.stream({ system: montarPrompt(c), history: c.historico, message: text }));

  // Persiste a resposta quando o stream termina, sem segurar a conexão.
  const gravar = collected.then(async (full) => {
    if (!full.trim()) return;
    const { error: gravou } = await db.from("guest_messages").insert({
      session_id: session.session_id,
      role: "assistant",
      autor: "assistente",
      content: full,
      token_usage: { provider: provider.name, model: provider.model },
    });
    if (gravou) throw new Error(gravou.message);
    await db
      .from("guest_sessions")
      .update({
        message_count: (sessionRow?.message_count ?? 0) + 1,
        last_message_at: new Date().toISOString(),
      })
      .eq("id", session.session_id);
  }).catch((e) => console.error("Falha ao gravar resposta do assistente:", e));
  // Sem isto o runtime pode encerrar a função assim que o stream fecha, antes de gravar.
  (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(gravar);

  return new Response(stream, {
    headers: {
      ...corsHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    },
  });
});
