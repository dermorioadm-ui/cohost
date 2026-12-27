import { optional, required } from "./env.ts";

/** Envio pela Meta Cloud API. A v21.0 usada antes deixa de existir em 21/01/2027. */
const GRAPH = "https://graph.facebook.com/v27.0";

async function enviar(para: string, conteudo: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${GRAPH}/${required("WHATSAPP_PHONE_NUMBER_ID")}/messages`, {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + required("WHATSAPP_ACCESS_TOKEN"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: `+${para}`, ...conteudo }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new Error(`WhatsApp ${res.status} (${e.code ?? "?"}): ${e.message ?? "sem detalhe"}`);
  }
  return String(body?.messages?.[0]?.id ?? "");
}

/** Texto livre: só dentro das 24h desde a última mensagem da pessoa. */
export const enviarTexto = (para: string, texto: string) =>
  enviar(para, { type: "text", text: { preview_url: false, body: texto.slice(0, 4096) } });

/** Template aprovado na Meta; `params` preenche {{1}}, {{2}}… na ordem. */
export const enviarTemplate = (para: string, nome: string, idioma: string, params: string[]) =>
  enviar(para, {
    type: "template",
    template: {
      name: nome,
      language: { code: idioma === "pt" ? optional("WHATSAPP_TEMPLATE_IDIOMA_PT", "pt_BR") : idioma },
      components: params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : [],
    },
  });
