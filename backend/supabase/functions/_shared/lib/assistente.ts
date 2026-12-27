import type { ChatTurn } from "./ai.ts";

/** Prompt da assistente do hóspede: o mesmo para o chat do link e o WhatsApp. */
export interface Contexto {
  imovel: string; hospede: string; locale: string; atendimento: "ia" | "humano";
  checkin_date: string | null; checkout_date: string | null;
  checkin_time: string | null; checkout_time: string | null;
  unidade: string | null; info: string | null;
  acesso_liberado: boolean; titular: boolean; wa_phone: string | null;
  historico: ChatTurn[];
}

/** A IA começa a resposta com isto quando não sabe ou é emergência. Nunca chega ao hóspede. */
export const MARCA = "[AVISAR]";

const RULES: Record<string, string> = {
  pt: `Regras:
- Responda em português do Brasil, de forma simpática, curta e direta.
- Use APENAS as informações do imóvel listadas acima. Nunca invente dado algum.
- Se a resposta não estiver acima, diga que vai confirmar com o responsável e ofereça o WhatsApp de urgência, se houver.
- Nada de listas longas nem textão: o hóspede está no celular.
- Se a pergunta for uma emergência (vazamento, incêndio, alguém ferido, não consegue entrar), oriente a acionar o responsável imediatamente e mostre o contato.`,
  en: `Rules:
- Reply in English, friendly, short and direct.
- Use ONLY the property information listed above. Never invent anything.
- If the answer is not above, say you'll confirm with the host and offer the emergency WhatsApp if there is one.
- No long lists or walls of text: the guest is on a phone.
- If it's an emergency (leak, fire, injury, can't get in), tell them to contact the host right away and show the contact.`,
  es: `Reglas:
- Responde en español, de forma simpática, corta y directa.
- Usa SOLO la información del inmueble listada arriba. Nunca inventes nada.
- Si la respuesta no está arriba, di que lo confirmarás con el responsable y ofrece el WhatsApp de urgencia, si existe.
- Nada de listas largas ni textos enormes: el huésped está en el móvil.
- Si es una emergencia (fuga, incendio, herido, no puede entrar), indícale contactar al responsable de inmediato y muestra el contacto.`,
};

const ROLE: Record<string, (name: string) => string> = {
  pt: (n) => `Você é o assistente virtual do imóvel "${n}". Ajuda o hóspede com dúvidas sobre o imóvel, acesso, regras e funcionamento.`,
  en: (n) => `You are the virtual assistant for the property "${n}". You help the guest with questions about the property, access, rules and how things work.`,
  es: (n) => `Eres el asistente virtual del inmueble "${n}". Ayudas al huésped con dudas sobre el inmueble, acceso, reglas y funcionamiento.`,
};

const ACESSO: Record<string, [string, string]> = {
  pt: ["A senha e as instruções de entrada são liberadas aqui a partir de 24 horas antes do check-in.",
    "A senha e as instruções de entrada só são passadas ao hóspede titular da reserva. Peça para falar com ele."],
  en: ["The door code and entry instructions are released here from 24 hours before check-in.",
    "The door code and entry instructions are only given to the main guest on the booking. Suggest asking them."],
  es: ["La clave y las instrucciones de entrada se liberan aquí desde 24 horas antes del check-in.",
    "La clave y las instrucciones de entrada solo se dan al huésped titular de la reserva. Sugiere hablar con él."],
};

export function montarPrompt(c: Contexto, opts: { avisar?: boolean } = {}): string {
  const l = ROLE[c.locale] ? c.locale : "pt";
  return [
    ROLE[l](c.imovel),
    `Hóspede: ${c.hospede}`,
    c.unidade && `Unidade: ${c.unidade}`,
    `Check-in: ${c.checkin_date ?? ""} ${c.checkin_time ?? "—"} | Check-out: ${c.checkout_date ?? ""} ${c.checkout_time ?? "—"}`,
    c.info
      ? `Informações do imóvel (fornecidas pelo proprietário):\n${c.info}`
      : "O proprietário ainda não preencheu as informações do imóvel.",
    !c.acesso_liberado && ACESSO[l][c.titular ? 0 : 1],
    RULES[l],
    opts.avisar &&
      `- Se a resposta não estiver nas informações acima, ou se for uma emergência, comece a resposta exatamente com ${MARCA}. O sistema remove essa marca e avisa o anfitrião.`,
  ].filter(Boolean).join("\n\n");
}

/** Rede de segurança: emergência avisa o anfitrião mesmo se a IA não marcar. */
export const ehEmergencia = (t: string) =>
  /inc[eê]ndio|pegando fogo|vazamento|vazando|cheiro de g[aá]s|ferid[oa]|machuc|sangr|socorro|emerg[eêé]nc|n[aã]o consigo entrar|trancad[oa]|assalt|\bfire\b|\bleak|smell gas|\bhurt\b|injur|locked out|can'?t get in|incendio|\bfuga\b|herid[oa]|no puedo entrar/i
    .test(t);
