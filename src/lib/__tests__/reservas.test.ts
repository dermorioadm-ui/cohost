import { describe, expect, it } from "vitest";
import { podeCancelarSozinha } from "../../../backend/supabase/functions/_shared/lib/reservas";

describe("podeCancelarSozinha", () => {
  const hoje = "2026-12-27";
  it("cancela reserva com check-in futuro que sumiu do feed", () => {
    expect(podeCancelarSozinha("2026-12-28", hoje)).toBe(true);
    expect(podeCancelarSozinha("2027-03-01", hoje)).toBe(true);
  });
  it("NÃO cancela se o check-in é hoje (estadia começando)", () => {
    expect(podeCancelarSozinha("2026-12-27", hoje)).toBe(false);
  });
  it("NÃO cancela estadia em andamento nem já encerrada (o feed some com elas)", () => {
    expect(podeCancelarSozinha("2026-12-25", hoje)).toBe(false);
    expect(podeCancelarSozinha("2026-12-20", hoje)).toBe(false);
  });
});
