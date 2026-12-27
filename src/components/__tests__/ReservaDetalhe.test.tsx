// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  regs: [] as unknown[], termos: [] as unknown[], itens: [] as unknown[], error: null as unknown,
  rpc: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/lib/api", () => ({
  supabase: {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.in = () => q;
      q.order = () =>
        Promise.resolve(
          tabela === "itens_quebrados"
            ? { data: state.itens, error: null }
            : { data: state.regs, error: state.error },
        );
      return q;
    },
    rpc: (...a: unknown[]) => (state.rpc as unknown as (...x: unknown[]) => unknown)(...a),
    storage: { from: () => ({ createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://x/${p}` }, error: null }) }) },
  },
  api: { termos: { listar: () => Promise.resolve(state.termos), link: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ReservaDetalhe, baseDoPrazo, documentoMascarado } from "../ReservaDetalhe";

let root: Root;
let host: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  state.regs = []; state.termos = []; state.itens = []; state.error = null; state.rpc.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("ReservaDetalhe", () => {
  it("mascara o documento", () => {
    expect(documentoMascarado("12345678901")).toBe("••••8901");
    expect(documentoMascarado(null)).toBe("");
  });

  it("estadia sem cadastro diz isso, sem inventar dados", async () => {
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush();
    expect(host.textContent).toContain("Sem cadastro de hóspede");
  });

  it("mostra hóspedes e avisa quando não há contrato assinado", async () => {
    state.regs = [{
      id: "g1", term_accepted_at: "2026-08-01T12:00:00Z",
      guest_people: [{ id: "p1", full_name: "Maria Souza", email: "m@x.com", phone_e164: "+5521999990000", document_type: "CPF", document_number: "12345678901", is_primary: true }],
    }];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush();
    expect(host.textContent).toContain("Maria Souza");
    expect(host.textContent).toContain("••••8901");
    expect(host.textContent).not.toContain("12345678901");
    expect(host.textContent).toContain("Sem contrato assinado");
  });

  it("oferece o PDF quando há contrato assinado", async () => {
    state.regs = [{ id: "g1", term_accepted_at: "2026-08-01T12:00:00Z", guest_people: [] }];
    state.termos = [{ id: "t1", registration_id: "g1", pdf_path: "a/b.pdf", signer_name: "Maria" }];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush();
    expect(host.textContent).not.toContain("Sem contrato assinado");
    expect(host.querySelectorAll("button").length).toBe(1);
  });

  it("falha de leitura mostra mensagem de recuperação", async () => {
    state.error = { message: "x" };
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush();
    expect(host.textContent).toContain("Tente de novo");
  });

  const reg = { id: "g1", term_accepted_at: "2026-08-01T12:00:00Z", chegada_confirmada_em: "2026-08-01T18:00:00Z", guest_people: [] };
  const item = (o: Record<string, unknown> = {}) => ({
    id: "i1", registration_id: "g1", item: "Cadeira da sala", descricao: "Perna quebrada", fotos: ["p/i1/1.jpg"], fotos_apagadas_em: null,
    reportado_em: "2026-08-01T19:00:00Z", chegada_em: "2026-08-01T18:00:00Z", previsto_em: "2026-08-01T17:00:00Z",
    prazo_base: "cheguei", prazo_limite: "2026-08-01T20:00:00Z", fora_do_prazo: false, status: "novo", ...o,
  });

  it("mostra o relato com a base do prazo e a foto", async () => {
    state.regs = [reg]; state.itens = [item()];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush(); await flush();
    expect(host.textContent).toContain("Itens quebrados relatados (1)");
    expect(host.textContent).toContain("Cadeira da sala");
    expect(host.textContent).toContain("No prazo");
    expect(host.textContent).toContain('contado do "Cheguei"');
    expect(host.querySelector("img")?.getAttribute("src")).toBe("https://x/p/i1/1.jpg");
    expect(host.textContent).toContain('Chegou (botão "Cheguei")');
  });

  it("relato atrasado aparece como FORA DO PRAZO e a base é o check-in previsto", async () => {
    state.regs = [{ ...reg, chegada_confirmada_em: null }];
    state.itens = [item({ fora_do_prazo: true, prazo_base: "checkin_previsto", chegada_em: null, fotos: [] })];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush(); await flush();
    expect(host.textContent).toContain("Fora do prazo");
    expect(host.textContent).toContain("contado do check-in previsto");
    expect(host.textContent).toContain('Ainda não tocou em "Cheguei"');
  });

  it("marcar como visto chama o banco e atualiza a tela", async () => {
    state.regs = [reg]; state.itens = [item({ fotos: [] })];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush(); await flush();
    const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.includes("Marcar como visto"))!;
    await act(async () => b.click());
    expect(state.rpc).toHaveBeenCalledWith("item_quebrado_status", { _id: "i1", _status: "visto" });
    expect(host.textContent).toContain("Visto");
    expect(host.textContent).not.toContain("Marcar como visto");
  });

  it("depois dos 30 dias diz que as fotos foram apagadas e mantém o texto", async () => {
    state.regs = [reg]; state.itens = [item({ fotos: [], fotos_apagadas_em: "2026-09-01T00:00:00Z" })];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush(); await flush();
    expect(host.textContent).toContain("Fotos apagadas em");
    expect(host.textContent).toContain("Perna quebrada");
    expect(host.querySelector("img")).toBeNull();
  });

  it("estadia sem relatos não mostra bloco de itens", async () => {
    state.regs = [reg];
    act(() => root.render(<ReservaDetalhe reservationId="r1" />));
    await flush(); await flush();
    expect(host.textContent).not.toContain("Itens quebrados relatados");
  });

  it("baseDoPrazo explica de onde as 2h foram contadas", () => {
    expect(baseDoPrazo({ prazo_base: "checkin_previsto", chegada_em: null, previsto_em: "2026-08-01T17:00:00Z" })).toContain("check-in previsto");
  });
});
