import { describe, expect, it } from "vitest";
import {
  caminhoDaFoto, dataHoraBR, fotoDoDataUrl, tipoDaImagem, validarRelato,
} from "../../../backend/supabase/functions/_shared/lib/itens";

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

describe("validarRelato", () => {
  it("limpa e aceita", () => {
    expect(validarRelato({ item: " Cadeira ", descricao: " Quebrou ", fotos: [] })).toEqual({ item: "Cadeira", descricao: "Quebrou", fotos: [] });
    expect(validarRelato({ item: "a", descricao: "b" })).toMatchObject({ fotos: [] });
  });
  it("recusa vazio, longo demais e fotos demais", () => {
    expect(validarRelato({ item: "", descricao: "x" })).toHaveProperty("erro");
    expect(validarRelato({ item: "x", descricao: "  " })).toHaveProperty("erro");
    expect(validarRelato({ item: "x".repeat(121), descricao: "y" })).toHaveProperty("erro");
    expect(validarRelato({ item: "x", descricao: "y".repeat(2001) })).toHaveProperty("erro");
    expect(validarRelato({ item: "x", descricao: "y", fotos: Array(6).fill("a") })).toHaveProperty("erro");
    expect(validarRelato({ item: "x", descricao: "y", fotos: [1] as unknown as string[] })).toHaveProperty("erro");
    expect(validarRelato({ item: 5 as unknown as string, descricao: "y" })).toHaveProperty("erro");
  });
});

describe("fotos pelo conteúdo real", () => {
  it("reconhece jpeg, png e webp pelos bytes", () => {
    expect(tipoDaImagem(Uint8Array.from(JPG))).toBe("image/jpeg");
    expect(tipoDaImagem(Uint8Array.from(PNG))).toBe("image/png");
    expect(tipoDaImagem(Uint8Array.from(WEBP))).toBe("image/webp");
    expect(tipoDaImagem(Uint8Array.from([1, 2, 3, 4]))).toBeNull();
  });
  it("não confia no tipo declarado: texto/exe com cabeçalho de imagem é recusado", () => {
    expect(fotoDoDataUrl(`data:image/jpeg;base64,${btoa("<html>oi</html>")}`)).toBeNull();
    expect(fotoDoDataUrl(`data:image/jpeg;base64,${b64(JPG)}`)?.mime).toBe("image/jpeg");
    // declarado png, conteúdo jpeg: vale o conteúdo
    expect(fotoDoDataUrl(`data:image/png;base64,${b64(JPG)}`)?.mime).toBe("image/jpeg");
  });
  it("recusa tipos fora da lista e base64 inválido", () => {
    expect(fotoDoDataUrl(`data:image/gif;base64,${b64(JPG)}`)).toBeNull();
    expect(fotoDoDataUrl(`data:application/pdf;base64,${b64(JPG)}`)).toBeNull();
    expect(fotoDoDataUrl("data:image/jpeg;base64,@@@")).toBeNull();
    expect(fotoDoDataUrl("")).toBeNull();
  });
  it("caminho fica na pasta do imóvel (a policy do dono lê pela 1ª pasta)", () => {
    expect(caminhoDaFoto("P", "R", 2, "image/webp")).toBe("P/R/2.webp");
    expect(caminhoDaFoto("P", "R", 1, "image/jpeg")).toBe("P/R/1.jpg");
  });
});

describe("dataHoraBR", () => {
  it("formata no fuso do app, não no do servidor", () => {
    expect(dataHoraBR("2026-12-27T17:05:00Z", "America/Sao_Paulo")).toBe("27/12 às 14:05");
    expect(dataHoraBR("2026-12-28T02:30:00Z", "America/Sao_Paulo")).toBe("27/12 às 23:30");
  });
});
