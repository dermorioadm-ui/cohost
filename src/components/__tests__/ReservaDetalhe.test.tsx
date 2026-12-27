// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ regs: [] as unknown[], termos: [] as unknown[], error: null as unknown }));

vi.mock("@/lib/api", () => ({
  supabase: {
    from: () => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.order = () => Promise.resolve({ data: state.regs, error: state.error });
      return q;
    },
  },
  api: { termos: { listar: () => Promise.resolve(state.termos), link: vi.fn() } },
}));

import { ReservaDetalhe, documentoMascarado } from "../ReservaDetalhe";

let root: Root;
let host: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  state.regs = []; state.termos = []; state.error = null;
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
});
