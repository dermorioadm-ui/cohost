// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

vi.mock("@/hooks/useAuth", () => { const user = { id: "eu" }; return { useAuth: () => ({ user }) }; });
vi.mock("@/lib/api", () => ({ supabase: { from: (t: string) => {
  // Como o admin: o banco devolve imóvel de todo mundo.
  let linhas: Record<string, unknown>[] = t === "properties" ? [{ id: "1", name: "Meu", owner_id: "eu", turnover_price: 1 }, { id: "2", name: "Da cliente", owner_id: "outra", turnover_price: 1 }] : [];
  const q: Record<string, unknown> = { eq: (c: string, v: unknown) => { linhas = linhas.filter((l) => l[c] === v); return q; }, then: (ok: (v: unknown) => void) => Promise.resolve({ data: linhas }).then(ok) };
  for (const k of ["select", "is", "order"]) q[k] = () => q;
  return q;
} } }));
import Imoveis from "../Imoveis";

it("admin vê na própria lista só os imóveis dele", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter><Imoveis /></MemoryRouter>); await new Promise((r) => setTimeout(r, 5)); });
  expect(host.textContent).toContain("Meu");
  expect(host.textContent).not.toContain("Da cliente");
  act(() => root.unmount());
});
