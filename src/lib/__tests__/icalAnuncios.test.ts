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
