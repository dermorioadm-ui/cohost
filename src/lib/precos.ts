/** Regras de tela da etapa Preço. O banco revalida tudo (0068). */
export const MAX_CONCORRENTES = 5;

const DOMINIO = /^([a-z0-9-]+\.)*(airbnb\.(com|com\.br|pt|es|co\.uk|fr|it|de)|booking\.com|vrbo\.com)$/i;

/** Devolve o link limpo ou o motivo da recusa. Não acessa o endereço. */
export function validarLink(texto: string): { url: string } | { erro: string } {
  let u: URL;
  try {
    u = new URL(texto.trim());
  } catch {
    return { erro: "Cole o link completo do anúncio, começando com https://" };
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !DOMINIO.test(u.hostname)) {
    return { erro: "Use um link do Airbnb, Booking ou Vrbo." };
  }
  if (u.pathname === "/") return { erro: "Esse é o link do site. Cole o link do anúncio." };
  // Sem os parâmetros (datas, rastreio): o mesmo anúncio não entra duas vezes.
  const url = `https://${u.hostname.toLowerCase()}${u.pathname}`;
  return url.length > 500 ? { erro: "Link longo demais." } : { url };
}

/** "1.234,50", "1234.5" ou "300" → número; null se não for valor positivo. */
export function lerValor(texto: string): number | null {
  const t = texto.replace(/R\$|\s/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(t)) return null;
  const n = Number(/,/.test(t) || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t);
  return n > 0 && n < 1e8 ? n : null;
}

export const reais = (n: number) =>
  Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
