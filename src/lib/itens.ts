/**
 * Regras de tela do relato de item quebrado — sem React, testáveis à parte.
 * O prazo de verdade é calculado no servidor; aqui só se exibe e se avisa.
 */

export const MAX_FOTOS = 5;

/** O prazo (ISO do servidor) já passou? `agoraMs` vem do relógio do SERVIDOR, não do aparelho. */
export const prazoPassou = (limiteIso: string | null | undefined, agoraMs: number): boolean =>
  Boolean(limiteIso) && agoraMs > new Date(limiteIso as string).getTime();

/**
 * Relógio do servidor no aparelho: `agora` (ISO do servidor) + o tempo que passou
 * desde que a resposta chegou. Evita que um relógio de celular errado mostre
 * "dentro do prazo" quando o servidor vai marcar "fora".
 */
export const relogioDoServidor = (agoraServidorIso: string, recebidoEmMs: number) => {
  const delta = new Date(agoraServidorIso).getTime() - recebidoEmMs;
  return () => Date.now() + delta;
};

export const horaCurta = (iso: string, locale: string): string =>
  new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

export const dataHoraCurta = (iso: string, locale: string): string =>
  new Date(iso).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Junta fotos novas às atuais respeitando o máximo. `sobrou` > 0 = algumas ficaram de fora. */
export function juntarFotos<T>(atuais: T[], novas: T[], max = MAX_FOTOS): { lista: T[]; sobrou: number } {
  const livre = Math.max(0, max - atuais.length);
  return { lista: [...atuais, ...novas.slice(0, livre)], sobrou: Math.max(0, novas.length - livre) };
}

/** Pode enviar? Devolve o motivo pelo qual não pode, ou null. */
export function relatoIncompleto(item: string, descricao: string): "item" | "descricao" | null {
  if (!item.trim()) return "item";
  if (!descricao.trim()) return "descricao";
  return null;
}
