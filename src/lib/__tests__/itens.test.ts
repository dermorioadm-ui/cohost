import { describe, expect, it, vi } from "vitest";
import { juntarFotos, prazoPassou, relatoIncompleto, relogioDoServidor } from "../itens";

describe("prazo e relógio do servidor", () => {
  it("passou só depois do limite", () => {
    const limite = "2026-12-27T12:00:00Z";
    expect(prazoPassou(limite, Date.parse("2026-12-27T11:59:59Z"))).toBe(false);
    expect(prazoPassou(limite, Date.parse("2026-12-27T12:00:01Z"))).toBe(true);
    expect(prazoPassou(null, Date.now())).toBe(false);
  });
  it("usa o relógio do servidor mesmo com o celular adiantado 3 horas", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-27T15:00:00Z")); // celular achando que são 15h
      const agora = relogioDoServidor("2026-12-27T12:00:00Z", Date.now()); // servidor: 12h
      vi.setSystemTime(new Date("2026-12-27T15:10:00Z")); // 10 min depois, no aparelho
      expect(new Date(agora()).toISOString()).toBe("2026-12-27T12:10:00.000Z");
      // com o relógio do aparelho, o prazo das 12:05 pareceria vencido; com o do servidor, ainda não
      expect(prazoPassou("2026-12-27T12:15:00Z", agora())).toBe(false);
      expect(prazoPassou("2026-12-27T12:05:00Z", agora())).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("fotos e formulário", () => {
  it("respeita o máximo de 5 e conta as que sobraram", () => {
    expect(juntarFotos([1, 2, 3], [4, 5, 6, 7])).toEqual({ lista: [1, 2, 3, 4, 5], sobrou: 2 });
    expect(juntarFotos([1, 2, 3, 4, 5], [6])).toEqual({ lista: [1, 2, 3, 4, 5], sobrou: 1 });
    expect(juntarFotos<number>([], [1])).toEqual({ lista: [1], sobrou: 0 });
  });
  it("exige item e descrição", () => {
    expect(relatoIncompleto(" ", "x")).toBe("item");
    expect(relatoIncompleto("Cadeira", " ")).toBe("descricao");
    expect(relatoIncompleto("Cadeira", "Perna quebrada")).toBeNull();
  });
});
