/**
 * Regras puras do relato de item quebrado — sem Deno nem banco, testáveis no vitest.
 * O banco revalida tudo (limites, pasta da foto, prazo); aqui se recusa cedo e com
 * mensagem em português, e se confere o que o banco não vê: o conteúdo da imagem.
 */

export const MAX_FOTOS = 5;
export const MAX_FOTO_BYTES = 5 * 1024 * 1024; // igual ao limite do bucket
export const MAX_CORPO_BYTES = 14 * 1024 * 1024; // 5 fotos + folga, antes de ler o JSON

export interface RelatoEntrada {
  item?: unknown;
  descricao?: unknown;
  fotos?: unknown;
}

export interface RelatoValido {
  item: string;
  descricao: string;
  fotos: string[];
}

/** Devolve o relato limpo, ou a mensagem do primeiro problema (para o hóspede). */
export function validarRelato(e: RelatoEntrada): RelatoValido | { erro: string } {
  const item = typeof e.item === "string" ? e.item.trim() : "";
  const descricao = typeof e.descricao === "string" ? e.descricao.trim() : "";
  if (!item) return { erro: "Diga qual item quebrou." };
  if (item.length > 120) return { erro: "O nome do item passa de 120 letras." };
  if (!descricao) return { erro: "Descreva o que aconteceu com o item." };
  if (descricao.length > 2000) return { erro: "A descrição passa de 2000 letras." };

  const fotos = e.fotos === undefined || e.fotos === null ? [] : e.fotos;
  if (!Array.isArray(fotos) || fotos.some((f) => typeof f !== "string")) {
    return { erro: "Fotos inválidas." };
  }
  if (fotos.length > MAX_FOTOS) return { erro: `Envie no máximo ${MAX_FOTOS} fotos.` };
  return { item, descricao, fotos: fotos as string[] };
}

export type MimeFoto = "image/jpeg" | "image/png" | "image/webp";

/** O tipo REAL da imagem pelos primeiros bytes — não confia no que o cliente declarou. */
export function tipoDaImagem(b: Uint8Array): MimeFoto | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  ) return "image/webp";
  return null;
}

export const extDoMime = (m: MimeFoto) => (m === "image/png" ? "png" : m === "image/webp" ? "webp" : "jpg");

/** data:image/...;base64,... → bytes + tipo real. null se não for jpeg/png/webp válido e dentro do limite. */
export function fotoDoDataUrl(dataUrl: string): { bytes: Uint8Array; mime: MimeFoto } | null {
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) return null;
  let bin: string;
  try {
    bin = atob(m[1].replace(/\s/g, ""));
  } catch {
    return null;
  }
  if (bin.length === 0 || bin.length > MAX_FOTO_BYTES) return null;
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const mime = tipoDaImagem(bytes);
  return mime ? { bytes, mime } : null;
}

/** Caminho no bucket: <imóvel>/<relato>/<n>.<ext> — a policy do dono lê pela 1ª pasta. */
export const caminhoDaFoto = (propertyId: string, relatoId: string, n: number, mime: MimeFoto) =>
  `${propertyId}/${relatoId}/${n}.${extDoMime(mime)}`;

/** "27/12 às 14:05" no fuso do app, para e-mail. */
export function dataHoraBR(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat("pt-BR", {
    timeZone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d);
  const p = (t: string) => f.find((x) => x.type === t)?.value ?? "";
  return `${p("day")}/${p("month")} às ${p("hour")}:${p("minute")}`;
}
