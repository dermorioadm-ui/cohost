import { describe, expect, it } from "vitest";
import { LIMITES, mover, mudou, numeroNoContrato, problemaDoContrato } from "../contrato";

const c = (t = "Silêncio", x = "Após as 22h.") => ({ titulo: t, texto: x });

describe("problemaDoContrato", () => {
  it("aceita um contrato válido", () => expect(problemaDoContrato("Meu contrato", [c()])).toBeNull());
  it("exige nome, cláusula, título e texto", () => {
    expect(problemaDoContrato(" ", [c()])).toMatch(/nome/);
    expect(problemaDoContrato("x", [])).toMatch(/pelo menos uma/);
    expect(problemaDoContrato("x", [c(" ")])).toMatch(/cláusula 1 está sem título/);
    expect(problemaDoContrato("x", [c(), c("A", "")])).toMatch(/cláusula 2 está sem texto/);
  });
  it("respeita os limites do banco", () => {
    expect(problemaDoContrato("x", [c("a", "x".repeat(LIMITES.texto + 1))])).toMatch(/passa de/);
    expect(problemaDoContrato("x", Array.from({ length: LIMITES.clausulas + 1 }, () => c()))).toMatch(/No máximo/);
  });
});

describe("mover / mudou / numeração", () => {
  it("troca vizinhas e não sai dos limites", () => {
    const l = [c("A"), c("B"), c("C")];
    expect(mover(l, 0, 1).map((x) => x.titulo)).toEqual(["B", "A", "C"]);
    expect(mover(l, 0, -1)).toBe(l);
    expect(mover(l, 2, 1)).toBe(l);
    expect(l.map((x) => x.titulo)).toEqual(["A", "B", "C"]); // não altera a original
  });
  it("detecta alteração", () => {
    expect(mudou({ titulo: "a", clausulas: [c()] }, { titulo: "a", clausulas: [c()] })).toBe(false);
    expect(mudou({ titulo: "a", clausulas: [c()] }, { titulo: "b", clausulas: [c()] })).toBe(true);
  });
  it("a primeira cláusula editável é a 2 (a 1 é a identificação fixa)", () => {
    expect(numeroNoContrato(0)).toBe(2);
  });
});
