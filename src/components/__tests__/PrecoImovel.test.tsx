// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ dados: {} as Record<string, unknown>, rpc: vi.fn(async () => ({ error: null })), erro: null as unknown }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api", () => ({ supabase: { rpc: m.rpc, from: (t: string) => {
  const r = () => Promise.resolve({ data: m.dados[t] ?? null, error: m.erro });
  const q: Record<string, unknown> = { then: (a: never, b: never) => r().then(a, b), maybeSingle: r };
  for (const k of ["select", "eq", "gte", "order", "limit"]) q[k] = () => q;
  return q;
} } }));
import { PrecoImovel } from "../PrecoImovel";

let root: Root; let host: HTMLDivElement;
const montar = async () => { await act(async () => { root.render(<PrecoImovel propertyId="p" />); await new Promise((r) => setTimeout(r, 0)); }); };
const botao = (t: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === t);
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); m.dados = {}; m.erro = null; m.rpc.mockClear(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("sem agente: nenhuma sugestão, e avisa que não altera o Airbnb", async () => {
  await montar();
  expect(host.textContent).toContain("Nenhuma sugestão ainda");
  expect(host.textContent).toContain("não altera o preço no Airbnb");
});
it("com 5 concorrentes some o campo de incluir", async () => {
  m.dados.precos_concorrentes = [1, 2, 3, 4, 5].map((i) => ({ id: String(i), url: `https://www.airbnb.com.br/rooms/${i}` }));
  await montar();
  expect(host.textContent).toContain("5 de 5");
  expect(botao("Incluir")).toBeUndefined();
});
it("aprovar envia o valor sugerido", async () => {
  m.dados.precos_sugestoes = [{ id: "s", data: "2027-01-10", valor_sugerido: 320, valor_final: null, motivo: "Feriado", status: "pendente" }];
  await montar();
  await act(async () => botao("Aprovar")!.click());
  expect(m.rpc).toHaveBeenCalledWith("preco_decidir", { _id: "s", _acao: "aprovar", _valor: 320 });
});
it("falha de leitura não vira tela vazia", async () => {
  m.erro = { message: "x" };
  await montar();
  expect(host.textContent).toContain("Não consegui carregar");
  expect(host.textContent).not.toContain("Nenhuma sugestão");
});
