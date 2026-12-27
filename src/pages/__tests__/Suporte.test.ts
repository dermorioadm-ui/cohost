import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/api", () => ({ supabase: {} }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
import { problemaDosAnexos } from "../Suporte";
describe("problemaDosAnexos", () => {
  const ok = { type: "image/png", size: 100 };
  it("aceita foto e PDF", () => expect(problemaDosAnexos([ok, { type: "application/pdf", size: 1 }])).toBeNull());
  it("recusa tipo, tamanho e quantidade", () => {
    expect(problemaDosAnexos([{ type: "text/html", size: 1 }])).toMatch(/foto/);
    expect(problemaDosAnexos([{ ...ok, size: 11 * 1024 * 1024 }])).toMatch(/10 MB/);
    expect(problemaDosAnexos(Array(6).fill(ok))).toMatch(/5 anexos/);
  });
});
