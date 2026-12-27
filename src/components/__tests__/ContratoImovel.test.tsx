// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixos = {
  identificacao: { titulo: "IDENTIFICAÇÃO DOS HÓSPEDES", texto: "Declaro..." },
  imagem: { titulo: "CONFIRMAÇÃO DE IDENTIDADE", texto: "Envio..." },
  assinatura: { titulo: "ASSINATURA", texto: "Assino..." },
};
const base = {
  padrao: { titulo: "Termo", clausulas: [{ titulo: "A", texto: "a" }], fixos },
  rascunho: null as unknown, publicado: null as unknown, historico: [] as unknown[],
};
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ supabase: { rpc } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ContratoImovel } from "../ContratoImovel";

let root: Root; let host: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const botao = (txt: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(txt));

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); rpc.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("ContratoImovel", () => {
  it("sem contrato próprio: diz que vale o padrão e oferece criar", async () => {
    rpc.mockResolvedValue({ data: base, error: null });
    act(() => root.render(<ContratoImovel propertyId="p1" />));
    await flush();
    expect(host.textContent).toContain("contrato padrão da plataforma");
    expect(botao("Criar contrato próprio")).toBeTruthy();
    expect(botao("Publicar")).toBeFalsy();
  });

  it("criar chama o banco com o imóvel certo", async () => {
    rpc.mockResolvedValue({ data: base, error: null });
    act(() => root.render(<ContratoImovel propertyId="p1" />));
    await flush();
    await act(async () => botao("Criar contrato próprio")!.click());
    expect(rpc).toHaveBeenCalledWith("contrato_rascunho_salvar", { _property_id: "p1" });
  });

  it("com rascunho: mostra blocos fixos travados e avisa que não vale ainda", async () => {
    rpc.mockResolvedValue({ data: { ...base, rascunho: { titulo: "Meu", clausulas: [{ titulo: "Silêncio", texto: "22h" }], atualizado_em: "2026-12-27T00:00:00Z" } }, error: null });
    act(() => root.render(<ContratoImovel propertyId="p1" />));
    await flush();
    expect(host.textContent).toContain("ainda não vale para os hóspedes");
    expect(host.textContent).toContain("1. IDENTIFICAÇÃO DOS HÓSPEDES");
    expect(host.textContent).toContain("3. CONFIRMAÇÃO DE IDENTIDADE");
    expect(host.textContent).toContain("4. ASSINATURA");
    expect(host.textContent).toContain("bloco fixo, não editável");
    expect(host.querySelectorAll("textarea").length).toBe(1);
    expect(botao("Publicar")).toBeTruthy();
  });

  it("falha ao carregar: mensagem e tentar de novo, sem dados inventados", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    act(() => root.render(<ContratoImovel propertyId="p1" />));
    await flush();
    expect(host.textContent).toContain("Não consegui carregar");
    expect(botao("Tentar de novo")).toBeTruthy();
  });
});
