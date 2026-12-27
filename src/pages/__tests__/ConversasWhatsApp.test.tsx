// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn(), responder: vi.fn(), sessao: {} as Record<string, unknown> }));
vi.mock("@/hooks/useAuth", () => { const user = { id: "u" }; return { useAuth: () => ({ user }) }; });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api", () => {
  const dados = (t: string) => t === "properties" ? [{ id: "p", name: "Apto 609" }] : t === "guest_sessions" ? [m.sessao]
    : [{ id: "1", role: "user", content: "tem berço?", created_at: new Date().toISOString(), autor: "hospede", envio_status: null }];
  const from = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "is", "eq", "order", "limit"]) q[k] = () => q;
    q.maybeSingle = async () => ({ data: dados(t)[0] });
    q.then = (ok: (v: unknown) => void) => Promise.resolve({ data: dados(t) }).then(ok);
    return q;
  };
  class ApiError extends Error {}
  return { supabase: { from, rpc: m.rpc }, responderWhatsApp: m.responder, ApiError };
});
import Conversas from "../Conversas";

let root: Root; let host: HTMLDivElement;
const espera = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const clicar = async (t: string) => { await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(t))!.click(); }); await espera(); };
const abrir = async (extra: Record<string, unknown>) => {
  m.sessao = { id: "s", property_id: "p", guest_name: "Maria", guest_phone_e164: null, message_count: 1, last_message_at: new Date().toISOString(),
    created_at: new Date().toISOString(), canal: "whatsapp", atendimento: "ia", wa_ultima_entrada_em: new Date().toISOString(), precisa_atencao_em: null, ...extra };
  await act(async () => { root.render(<Conversas />); }); await espera();
};
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); m.rpc.mockReset().mockResolvedValue({ error: null }); m.responder.mockReset().mockResolvedValue({ ok: true }); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("mostra que precisa de atenção e assume", async () => {
  await abrir({ precisa_atencao_em: new Date().toISOString() });
  expect(host.textContent).toContain("Precisa de você");
  await clicar("Maria");
  expect(host.querySelector("textarea")).toBeNull();
  await clicar("Assumir");
  expect(m.rpc).toHaveBeenCalledWith("conversa_assumir", { _session: "s", _assumir: true });
});
it("queda de rede repete com o mesmo id", async () => {
  await abrir({ atendimento: "humano" });
  await clicar("Maria");
  const ta = host.querySelector("textarea")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(ta, "oi"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  m.responder.mockRejectedValueOnce(new TypeError("rede"));
  await clicar("Enviar no WhatsApp"); await clicar("Enviar no WhatsApp");
  expect(m.responder).toHaveBeenCalledTimes(2);
  expect(m.responder.mock.calls[0][0].id).toBe(m.responder.mock.calls[1][0].id);
});
it("fora das 24h não oferece envio; chat do link é só leitura", async () => {
  await abrir({ atendimento: "humano", wa_ultima_entrada_em: new Date(Date.now() - 90_000_000).toISOString() });
  await clicar("Maria");
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).toContain("24 horas");
});
