import { describe, expect, it } from "vitest";
import { lerValor, validarLink } from "../precos";

describe("validarLink", () => {
  it("aceita anúncio e tira parâmetros", () => {
    expect(validarLink(" https://www.airbnb.com.br/rooms/12?check_in=1 ")).toEqual({ url: "https://www.airbnb.com.br/rooms/12" });
    expect(validarLink("https://www.booking.com/hotel/br/x.pt-br.html")).toHaveProperty("url");
  });
  it.each(["", "airbnb.com/rooms/1", "http://airbnb.com/rooms/1", "https://airbnb.com.golpe.com/rooms/1",
    "https://airbnb.com@golpe.com/x", "https://meuairbnb.com/rooms/1", "https://www.airbnb.com.br/", "javascript:alert(1)"])(
    "recusa %s", (u) => expect(validarLink(u)).toHaveProperty("erro"));
});
describe("lerValor", () => {
  it.each([["300", 300], ["1.234,50", 1234.5], ["1234.5", 1234.5], ["R$ 250,00", 250], ["1.500", 1500]])("%s", (t, n) => expect(lerValor(t)).toBe(n));
  it.each(["", "0", "-5", "abc", "1,2,3"])("recusa '%s'", (t) => expect(lerValor(t)).toBeNull());
});
