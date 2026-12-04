import { describe, expect, it } from "vitest";
import { gruposDe, nomeDaFonte, ordenarFontes } from "@/lib/icalChannels";

const f = (id: string, provider: string, label: string | null) => ({ id, provider, label });

describe("anúncios do imóvel", () => {
  it("Booking do Anúncio 1 continua sendo do Anúncio 1", () => {
    const lista = [f("1", "airbnb", "Anúncio 1"), f("2", "booking", "Anúncio 1")];
    expect(lista.map(nomeDaFonte)).toEqual(["Anúncio 1 · Airbnb", "Anúncio 1 · Booking.com"]);
  });

  it("dois anúncios, cada um com Airbnb e Booking, saem agrupados e na ordem", () => {
    const lista = [
      f("a", "booking", "Anúncio 2"),
      f("b", "airbnb", "Anúncio 1"),
      f("c", "airbnb", "Anúncio 2"),
      f("d", "booking", "Anúncio 1"),
    ];
    expect(ordenarFontes(lista).map(nomeDaFonte)).toEqual([
      "Anúncio 2 · Airbnb",
      "Anúncio 2 · Booking.com",
      "Anúncio 1 · Airbnb",
      "Anúncio 1 · Booking.com",
    ]);
    expect(gruposDe(lista)).toEqual(["Anúncio 2", "Anúncio 1"]);
  });

  it("fonte antiga, sem nome, é o Anúncio 1 — Airbnb e Booking juntos", () => {
    const lista = [f("1", "booking", null), f("2", "airbnb", null)];
    expect(gruposDe(lista)).toEqual(["Anúncio 1"]);
    expect(ordenarFontes(lista).map(nomeDaFonte)).toEqual([
      "Anúncio 1 · Airbnb",
      "Anúncio 1 · Booking.com",
    ]);
  });
});

import { anuncioParaNovo } from "@/lib/icalChannels";

describe("anúncio do calendário novo (automático)", () => {
  it("primeiro calendário vira Anúncio 1", () => {
    expect(anuncioParaNovo([], "airbnb")).toBe("Anúncio 1");
  });
  it("Airbnb novo, com o Anúncio 1 já no Airbnb, vira Anúncio 2", () => {
    expect(anuncioParaNovo([f("1", "airbnb", null)], "airbnb")).toBe("Anúncio 2");
  });
  it("Booking novo, com o Anúncio 1 só no Airbnb, completa o Anúncio 1", () => {
    expect(anuncioParaNovo([f("1", "airbnb", null)], "booking")).toBe("Anúncio 1");
  });
  it("com 1 e 2 no Airbnb, o Booking entra no 1; o segundo Booking, no 2; o terceiro Airbnb, no 3", () => {
    const a = [f("1", "airbnb", "Anúncio 1"), f("2", "airbnb", "Anúncio 2")];
    expect(anuncioParaNovo(a, "booking")).toBe("Anúncio 1");
    expect(anuncioParaNovo([...a, f("3", "booking", "Anúncio 1")], "booking")).toBe("Anúncio 2");
    expect(anuncioParaNovo(a, "airbnb")).toBe("Anúncio 3");
  });
});
