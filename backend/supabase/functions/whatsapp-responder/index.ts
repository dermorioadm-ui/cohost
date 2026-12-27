import { AppError, errors, handler, json, readJson } from "../_shared/lib/http.ts";
import { admin, requireUser } from "../_shared/lib/db.ts";
import { env } from "../_shared/lib/env.ts";
import { enviarTexto } from "../_shared/lib/whatsapp.ts";

/** O anfitrião responde ao hóspede no WhatsApp. Responder já assume a conversa. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ERRO: Record<string, () => AppError> = {
  nao_encontrada: () => errors.notFound("Conversa não encontrada"),
  parou: () => new AppError("parou", "Este hóspede pediu para não receber mensagens.", 409),
  janela: () => new AppError("janela", "Passaram 24 horas da última mensagem do hóspede. O WhatsApp só libera quando ele escrever de novo.", 409),
};

export default handler(async (req) => {
  if (req.method !== "POST") throw errors.invalid("Use POST");
  const user = await requireUser(req);
  const b = await readJson<{ session_id?: string; id?: string; texto?: string }>(req);
  const texto = (b.texto ?? "").trim();
  if (!UUID.test(b.session_id ?? "") || !UUID.test(b.id ?? "")) throw errors.invalid("Conversa inválida");
  if (!texto || texto.length > 4000) throw errors.invalid("A mensagem precisa ter de 1 a 4000 letras");
  if (!env.whatsappEnabled()) throw new AppError("desligado", "O WhatsApp ainda não está ligado.", 409);

  const db = admin();
  const { data, error } = await db.rpc("conversa_preparar", { _session: b.session_id, _user: user.id, _id: b.id, _texto: texto });
  if (error) throw errors.upstream("Não consegui enviar. Tente de novo.");
  if (data.erro === "repetida") return json({ ok: true, repetida: true });
  if (data.erro) throw ERRO[data.erro]();

  try {
    const wamid = await enviarTexto(data.phone, texto);
    await db.rpc("conversa_enviada", { _id: b.id, _wamid: wamid });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    console.error("whatsapp-responder:", m);
    await db.rpc("conversa_enviada", { _id: b.id, _wamid: null, _erro: m });
    throw errors.upstream("O WhatsApp não aceitou a mensagem. Tente de novo.");
  }
  return json({ ok: true });
});
