import { corsHeaders, json } from "../_shared/lib/http.ts";
import { admin } from "../_shared/lib/db.ts";
import { env, optional } from "../_shared/lib/env.ts";
import { chatProvider, RECUSA } from "../_shared/lib/ai.ts";
import { type Contexto, ehEmergencia, MARCA, montarPrompt } from "../_shared/lib/assistente.ts";
import { enviarTexto } from "../_shared/lib/whatsapp.ts";

/**
 * Webhook da Meta Cloud API: mensagens dos hóspedes e status de entrega.
 *
 * Sem WHATSAPP_APP_SECRET ele RECUSA tudo: sem assinatura, qualquer um fingiria
 * ser um hóspede. Quem decide de qual estadia é a mensagem é whatsapp_receber(),
 * no banco. Aqui só se conversa com a IA e com a Meta.
 */
type Db = ReturnType<typeof admin>;
type Obj = Record<string, unknown>;

async function assinaturaValida(req: Request, raw: string): Promise<boolean> {
  const segredo = optional("WHATSAPP_APP_SECRET");
  const header = req.headers.get("x-hub-signature-256") ?? "";
  if (!segredo || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = Uint8Array.from(header.slice(7).match(/../g)!, (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", key, mac, new TextEncoder().encode(raw));
}

const T: Record<string, Record<string, string>> = {
  pt: {
    parou: "Pronto, você não vai mais receber mensagens por aqui. Se mudar de ideia, escreva VOLTAR.",
    voltou: "Tudo certo, voltamos a conversar por aqui. Como posso ajudar?",
    qual: "Você tem mais de uma estadia. Sobre qual quer falar? Responda com o número:",
    escolhida: "Certo! Como posso ajudar? (Para mudar de estadia, escreva TROCAR.)",
    midia: "Por enquanto só consigo ler texto. Pode escrever? Já avisei o anfitrião.",
    falha: "Não consegui responder agora. Já avisei o anfitrião.",
  },
  en: {
    parou: "Done, you won't get messages here anymore. If you change your mind, reply START.",
    voltou: "All set, we're talking again. How can I help?",
    qual: "You have more than one stay. Which one is this about? Reply with the number:",
    escolhida: "Got it! How can I help? (To switch stays, reply CHANGE.)",
    midia: "I can only read text for now. Could you type it? I've let the host know.",
    falha: "I couldn't answer right now. I've let the host know.",
  },
  es: {
    parou: "Listo, ya no recibirás mensajes por aquí. Si cambias de idea, escribe VOLVER.",
    voltou: "Todo listo, volvemos a hablar por aquí. ¿En qué puedo ayudar?",
    qual: "Tienes más de una estadía. ¿Sobre cuál quieres hablar? Responde con el número:",
    escolhida: "¡Perfecto! ¿En qué puedo ayudar? (Para cambiar de estadía, escribe CAMBIAR.)",
    midia: "Por ahora solo puedo leer texto. ¿Puedes escribirlo? Ya avisé al anfitrión.",
    falha: "No pude responder ahora. Ya avisé al anfitrión.",
  },
};
// Um texto só para quem não tem estadia: não diz se o número existe na base.
const SEM_ESTADIA = "Olá! Este é o atendimento automático a hóspedes. Não encontrei uma estadia ativa para este número. Fale com o seu anfitrião.\n\n" +
  "Hi! I couldn't find an active stay for this number. Please contact your host.";
const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

async function rpc<R>(db: Db, nome: string, args: Obj): Promise<R> {
  const { data, error } = await db.rpc(nome, args);
  if (error) throw new Error(`${nome}: ${error.message}`);
  return data as R;
}

/** Grava, envia e registra. Devolve false se o anfitrião assumiu nesse meio tempo. */
async function responder(db: Db, sessao: string, para: string, texto: string, uso: Obj | null = null): Promise<boolean> {
  const id = await rpc<string | null>(db, "assistente_preparar", { _session: sessao, _texto: texto, _uso: uso });
  if (!id) return false;
  try {
    const wamid = await enviarTexto(para, texto);
    await rpc(db, "conversa_enviada", { _id: id, _wamid: wamid });
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await rpc(db, "conversa_enviada", { _id: id, _wamid: null, _erro: erro });
    throw e;
  }
  return true;
}

async function atenderComIA(db: Db, sessao: string, pergunta: string, locale: string) {
  const avisar = (motivo: string) => rpc(db, "conversa_avisar", { _session: sessao, _motivo: motivo, _texto: pergunta });
  const urgente = ehEmergencia(pergunta);
  // Antes da IA: uma emergência não espera o modelo responder.
  if (urgente) await avisar("emergencia");

  const c = await rpc<Contexto>(db, "assistente_contexto", { _session: sessao });
  let texto = "";
  let uso: Obj | null = null;
  try {
    const ia = chatProvider();
    // A pergunta já está gravada como última do histórico.
    const historico = c.historico.slice(0, -1);
    for await (const p of ia.stream({ system: montarPrompt(c, { avisar: true }), history: historico, message: pergunta })) texto += p;
    uso = { provider: ia.name, model: ia.model };
  } catch (e) {
    console.error("whatsapp: IA falhou:", e instanceof Error ? e.message : e);
    texto = "";
  }
  const naoSabe = texto.includes(MARCA) || texto.includes(RECUSA);
  texto = texto.replaceAll(MARCA, "").trim();
  if (!texto) {
    if (!urgente) await avisar("falha");
    texto = T[locale].falha;
  } else if (naoSabe && !urgente) await avisar("nao_sabe");
  await responder(db, sessao, c.wa_phone!, texto, uso);
}

async function tratarMensagem(db: Db, m: Obj) {
  const de = String(m.from ?? "");
  const id = String(m.id ?? "");
  // Quem usa nome de usuário no WhatsApp pode chegar sem telefone: não há como achar a estadia.
  if (!de || !id) return console.warn("whatsapp: mensagem sem telefone ou id, ignorada");
  const tipo = String(m.type ?? "text");
  if (tipo === "reaction" || tipo === "system") return;
  const texto = (m.text as Obj | undefined)?.body ?? (m.button as Obj | undefined)?.text ?? null;
  const quando = Number(m.timestamp) > 0 ? new Date(Number(m.timestamp) * 1000) : new Date();

  const r = await rpc<Obj>(db, "whatsapp_receber", { _wa_id: id, _phone: de, _texto: texto, _tipo: tipo, _em: quando.toISOString() });
  const l = T[String(r.locale)] ? String(r.locale) : "pt";
  const sessao = r.session_id as string;
  const conteudo = String(r.texto ?? texto ?? `[${tipo}]`);
  try {
    switch (r.acao) {
      case "sem_estadia": await enviarTexto(de, SEM_ESTADIA); break;
      case "parou": case "voltou": case "escolhida": await enviarTexto(de, T[l][r.acao as string]); break;
      case "escolher": {
        const ops = r.opcoes as Array<{ imovel: string; checkin: string; checkout: string }>;
        await enviarTexto(de, [T[l].qual, ...ops.slice(0, 9).map((o, i) => `${i + 1}. ${o.imovel} (${br(o.checkin)} a ${br(o.checkout)})`)].join("\n"));
        break;
      }
      case "ia": await atenderComIA(db, sessao, conteudo, l); break;
      case "midia":
        await rpc(db, "conversa_avisar", { _session: sessao, _motivo: "midia", _texto: conteudo });
        await responder(db, sessao, de, T[l].midia);
        break;
      case "humano":
        await rpc(db, "conversa_avisar", { _session: sessao, _motivo: ehEmergencia(conteudo) ? "emergencia" : "mensagem", _texto: conteudo });
        break;
    }
  } catch (e) {
    console.error(`whatsapp: falha ao tratar ${id}:`, e instanceof Error ? e.message : e);
    if (sessao) await rpc(db, "conversa_avisar", { _session: sessao, _motivo: "falha", _texto: conteudo });
  }
  if (sessao) await db.from("whatsapp_entradas").update({ processado_em: new Date().toISOString() }).eq("wa_id", id);
}

async function processar(payload: Obj) {
  const db = admin();
  for (const entry of (payload.entry ?? []) as Obj[]) {
    for (const change of (entry.changes ?? []) as Obj[]) {
      const v = (change.value ?? {}) as Obj;
      if ((v.metadata as Obj | undefined)?.phone_number_id !== optional("WHATSAPP_PHONE_NUMBER_ID")) continue;
      for (const s of (v.statuses ?? []) as Obj[]) {
        const erro = (s.errors as Obj[] | undefined)?.[0];
        await rpc(db, "whatsapp_status", {
          _wamid: String(s.id ?? ""), _status: String(s.status ?? ""), _codigo: erro ? Number(erro.code) : null,
          _erro: erro ? String(erro.title ?? erro.message ?? "") : null, _phone: String(s.recipient_id ?? "") || null,
        }).catch((e) => console.error("whatsapp: status:", e.message));
      }
      for (const m of (v.messages ?? []) as Obj[]) {
        await tratarMensagem(db, m).catch((e) => console.error("whatsapp: mensagem:", e instanceof Error ? e.message : e));
      }
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const esperado = optional("WHATSAPP_VERIFY_TOKEN");
    if (esperado && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === esperado) {
      return new Response(q.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return json({ error: "método não suportado" }, 405);

  const raw = await req.text();
  if (!(await assinaturaValida(req, raw))) {
    console.warn("whatsapp-webhook: assinatura inválida ou WHATSAPP_APP_SECRET ausente");
    return json({ error: "assinatura inválida" }, 401);
  }
  if (!env.whatsappEnabled()) return json({ ok: true, desligado: true });

  let payload: Obj;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }
  // A Meta reenvia se demorar: confirma já e atende em seguida. Se cair no meio,
  // whatsapp_pendentes() avisa o anfitrião.
  const tarefa = processar(payload);
  const rt = (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt) rt.waitUntil(tarefa); else await tarefa;
  return json({ ok: true });
});
