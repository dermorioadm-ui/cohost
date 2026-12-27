/**
 * Regras do editor de contrato por imóvel, sem React — testáveis à parte.
 * O banco revalida tudo (contrato_validar_clausulas); aqui é só para avisar
 * antes do clique, não para confiar.
 */

export interface Clausula {
  titulo: string;
  texto: string;
}

export const LIMITES = { clausulas: 30, titulo: 120, texto: 6000, total: 40000 } as const;

/** Primeira pendência do contrato, ou null se pode salvar/publicar. */
export function problemaDoContrato(titulo: string, clausulas: Clausula[]): string | null {
  if (!titulo.trim()) return "Dê um nome ao contrato.";
  if (clausulas.length < 1) return "Inclua pelo menos uma cláusula.";
  if (clausulas.length > LIMITES.clausulas) return `No máximo ${LIMITES.clausulas} cláusulas.`;
  let total = 0;
  for (const [i, c] of clausulas.entries()) {
    if (!c.titulo.trim()) return `A cláusula ${i + 1} está sem título.`;
    if (!c.texto.trim()) return `A cláusula ${i + 1} está sem texto.`;
    if (c.titulo.trim().length > LIMITES.titulo) return `O título da cláusula ${i + 1} passa de ${LIMITES.titulo} letras.`;
    if (c.texto.trim().length > LIMITES.texto) return `O texto da cláusula ${i + 1} passa de ${LIMITES.texto} letras.`;
    total += c.texto.length;
  }
  if (total > LIMITES.total) return "O contrato ficou longo demais.";
  return null;
}

/** Move a cláusula `i` para cima (-1) ou para baixo (+1). Devolve cópia. */
export function mover<T>(lista: T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta;
  if (j < 0 || j >= lista.length) return lista;
  const nova = [...lista];
  [nova[i], nova[j]] = [nova[j], nova[i]];
  return nova;
}

/** Diferença entre o que está na tela e o último rascunho salvo. */
export function mudou(a: { titulo: string; clausulas: Clausula[] }, b: { titulo: string; clausulas: Clausula[] }): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** O número que a cláusula `i` (0-based) terá no texto final: a 1 é o bloco fixo. */
export const numeroNoContrato = (i: number) => i + 2;
