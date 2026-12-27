// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(public code: string, message: string, public status: number) { super(message); }
  }
  return {
    ApiError,
    token: "tok" as string | null,
    estado: vi.fn(),
    cheguei: vi.fn(),
    relatar: vi.fn(),
  };
});

vi.mock("@/lib/api", () => ({
  ApiError: m.ApiError,
  guestSession: { get: () => m.token, set: vi.fn(), clear: vi.fn(), key: (s: string) => s },
  guestApi: { itens: { estado: m.estado, cheguei: m.cheguei, relatar: m.relatar }, checkout: vi.fn(), register: vi.fn(), chat: vi.fn() },
  supabase: { rpc: async () => ({ data: null, error: null }) },
}));

import GuestChat from "../GuestChat";

let root: Root; let host: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const botao = (txt: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(txt)) as HTMLButtonElement | undefined;
const digitar = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const montar = async () => {
  act(() => root.render(
    <MemoryRouter initialEntries={["/c/slug-x"]}><Routes><Route path="/c/:slug" element={<GuestChat />} /></Routes></MemoryRouter>,
  ));
  await flush(); await flush();
};
const semChegada = { ok: true, chegada_em: null, previsto_em: "2026-12-27T17:00:00Z", limite_em: "2026-12-27T19:00:00Z", base: "checkin_previsto", agora: "2026-12-27T17:30:00Z", itens: [] };

beforeEach(() => {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  vi.stubGlobal("localStorage", { getItem: () => "pt", setItem: () => undefined, removeItem: () => undefined });
  m.token = "tok"; m.estado.mockReset(); m.cheguei.mockReset(); m.relatar.mockReset();
  m.estado.mockResolvedValue(semChegada);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("hóspede: Cheguei e item quebrado", () => {
  it("sem cadastro não aparece Cheguei nem relato", async () => {
    m.token = null;
    await montar();
    expect(botao("Cheguei")).toBeUndefined();
    expect(botao("Relatar item quebrado")).toBeUndefined();
    expect(m.estado).not.toHaveBeenCalled();
  });

  it("com cadastro: mostra Cheguei e, ao tocar, mostra o horário e o limite de 2h", async () => {
    await montar();
    expect(botao("Cheguei")).toBeTruthy();
    m.cheguei.mockResolvedValue({ ok: true });
    m.estado.mockResolvedValue({ ...semChegada, chegada_em: "2026-12-27T17:31:00Z", limite_em: "2026-12-27T19:31:00Z", base: "cheguei" });
    await act(async () => botao("Cheguei")!.click());
    await flush();
    expect(m.cheguei).toHaveBeenCalledWith("tok");
    expect(host.textContent).toContain("Chegada registrada às");
    expect(host.textContent).toContain("Avise itens quebrados até");
    expect(botao("Cheguei")).toBeUndefined(); // já registrado: o botão sai (vale o primeiro toque)
  });

  it("Cheguei antes do check-in mostra a explicação, não erro técnico", async () => {
    await montar();
    m.cheguei.mockRejectedValue(new m.ApiError("invalid", "x", 400));
    await act(async () => botao("Cheguei")!.click());
    await flush();
    expect(host.textContent).toContain("disponível a partir do dia do check-in");
  });

  it("formulário exige item e descrição antes de enviar", async () => {
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    await act(async () => botao("Enviar relato")!.click());
    expect(host.textContent).toContain("Diga qual item.");
    digitar(host.querySelector("#item-nome") as HTMLInputElement, "Cadeira");
    await act(async () => botao("Enviar relato")!.click());
    expect(host.textContent).toContain("Descreva o que aconteceu.");
    expect(m.relatar).not.toHaveBeenCalled();
  });

  it("envio no prazo: confirma que o anfitrião foi avisado", async () => {
    m.relatar.mockResolvedValue({ ok: true, id: "i1", reportado_em: "2026-12-27T17:40:00Z", fora_do_prazo: false, prazo_limite: "2026-12-27T19:00:00Z", fotos: 0 });
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    digitar(host.querySelector("#item-nome") as HTMLInputElement, "  Cadeira  ");
    digitar(host.querySelector("#item-desc") as HTMLTextAreaElement, "Perna quebrada");
    await act(async () => botao("Enviar relato")!.click());
    await flush();
    expect(m.relatar).toHaveBeenCalledWith("tok", { item: "Cadeira", descricao: "Perna quebrada", fotos: [] });
    expect(host.textContent).toContain("Relato enviado. O anfitrião foi avisado.");
    // só a caixa de confirmação (a regra explicativa da tela sempre cita "fora do prazo")
    expect(host.querySelector("[role=status]")?.textContent).not.toContain("fora do prazo");
    expect(botao("Relatar outro item")).toBeTruthy();
  });

  it("envio atrasado é aceito e o hóspede é avisado de que ficou fora do prazo", async () => {
    m.relatar.mockResolvedValue({ ok: true, id: "i2", reportado_em: "2026-12-27T21:00:00Z", fora_do_prazo: true, prazo_limite: "2026-12-27T19:00:00Z", fotos: 0 });
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    digitar(host.querySelector("#item-nome") as HTMLInputElement, "TV");
    digitar(host.querySelector("#item-desc") as HTMLTextAreaElement, "Tela rachada");
    await act(async () => botao("Enviar relato")!.click());
    await flush();
    expect(host.querySelector("[role=status]")?.textContent).toContain("fora do prazo");
    expect(host.querySelector("[role=status]")?.textContent).toContain("o anfitrião foi avisado");
  });

  it("depois do limite, avisa ANTES de enviar que será marcado fora do prazo (pelo relógio do servidor)", async () => {
    // servidor diz que são 21h e o limite foi 19h, mesmo que o celular ache outra coisa
    m.estado.mockResolvedValue({ ...semChegada, agora: "2026-12-27T21:00:00Z" });
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    await flush();
    expect(host.textContent).toContain("O prazo de 2 horas já passou");
  });

  it("falha do servidor mostra mensagem de recuperação e mantém o que foi digitado", async () => {
    m.relatar.mockRejectedValue(new m.ApiError("upstream", "x", 502));
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    digitar(host.querySelector("#item-nome") as HTMLInputElement, "Cadeira");
    digitar(host.querySelector("#item-desc") as HTMLTextAreaElement, "Quebrada");
    await act(async () => botao("Enviar relato")!.click());
    await flush();
    expect(host.textContent).toContain("Não consegui enviar o relato");
    expect((host.querySelector("#item-nome") as HTMLInputElement).value).toBe("Cadeira");
  });

  it("lista os relatos já enviados com a marca de prazo", async () => {
    m.estado.mockResolvedValue({ ...semChegada, itens: [
      { id: "a", item: "Torneira", reportado_em: "2026-12-27T17:35:00Z", fora_do_prazo: false },
      { id: "b", item: "Espelho", reportado_em: "2026-12-27T21:35:00Z", fora_do_prazo: true },
    ] });
    await montar();
    await act(async () => botao("Relatar item quebrado")!.click());
    await flush();
    expect(host.textContent).toContain("Torneira");
    expect(host.textContent).toContain("Espelho");
    expect(host.textContent).toMatch(/Espelho[\s\S]*fora do prazo/);
  });
});
