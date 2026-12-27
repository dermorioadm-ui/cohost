// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn(), erro: vi.fn() }));
vi.mock("@/lib/api", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: m.erro } }));
import { ConferirFrigobar } from "../ConferirFrigobar";
import { FrigobarImovel } from "../FrigobarImovel";

let root: Root; let host: HTMLDivElement;
const montar = async (n: ReactNode) => { await act(async () => { root.render(n); await new Promise((r) => setTimeout(r, 0)); }); };
const clicar = async (t: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(t))!.click(); });
const digitar = (el: HTMLInputElement, v: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const responder = (data: unknown) => m.rpc.mockResolvedValue({ data, error: null });
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); m.rpc.mockReset(); m.erro.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const pendente = { itens: [], movimentos: [], pendentes: [{ id: "c", checkout_date: "2026-12-20", itens: [
  { item_id: "a", nome: "Água", preco: 5, esperado: 6, contado: 4 }, { item_id: "b", nome: "Coca", preco: 8, esperado: 3, contado: 3 }] }] };

it("dono: sugere a falta como consumo e envia todos os itens", async () => {
  responder(pendente);
  await montar(<FrigobarImovel propertyId="p" />);
  expect(host.textContent).toContain("Nada é cobrado automaticamente");
  expect(host.textContent).toMatch(/Total consumido: R\$\s10,00/);
  await clicar("Confirmar consumo");
  expect(m.rpc).toHaveBeenCalledWith("frigobar_confirmar", { _id: "c", _consumo: { a: 2, b: 0 } });
});
it("dono: não deixa confirmar mais do que faltou", async () => {
  responder(pendente);
  await montar(<FrigobarImovel propertyId="p" />);
  digitar(host.querySelector("input")!, "3");
  await clicar("Confirmar consumo");
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(m.erro).toHaveBeenCalled();
});
it("diarista: some sem frigobar", async () => {
  responder({ enviada: false, confirmada: false, itens: [] });
  await montar(<ConferirFrigobar taskId="t" />);
  expect(host.textContent).toBe("");
});
it("diarista: exige contar tudo e envia números", async () => {
  responder({ enviada: false, confirmada: false, itens: [{ id: "a", nome: "Água", contado: null }] });
  await montar(<ConferirFrigobar taskId="t" />);
  await clicar("Conferir frigobar");
  await clicar("Enviar contagem");
  expect(m.rpc).toHaveBeenCalledTimes(1);
  digitar(host.querySelector("input")!, "0");
  await clicar("Enviar contagem");
  expect(m.rpc).toHaveBeenCalledWith("frigobar_conferir", { _task: "t", _contagem: { a: 0 } });
});
