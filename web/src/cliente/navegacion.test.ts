import { describe, expect, it } from "vitest";
import { anunciarSalida, destinoTrasEntrar, estaSaliendo, esRutaPublica, rutaEntrar, volverSeguro } from "./navegacion";

describe("volverSeguro", () => {
  it("acepta rutas internas con su búsqueda", () => {
    expect(volverSeguro("/sesion/abc")).toBe("/sesion/abc");
    expect(volverSeguro("/perfiles/1/errores?estado=superado")).toBe("/perfiles/1/errores?estado=superado");
  });

  it("rechaza lo que podría llevar a otro sitio", () => {
    for (const valor of [
      "https://malo.example",
      "//malo.example",
      "/\\malo.example",
      "javascript:alert(1)",
      "sesion/abc",
      "/\tmalo",
      "",
      null,
      undefined,
    ]) {
      expect(volverSeguro(valor)).toBeNull();
    }
  });

  it("no vuelve a «Entrar» ni a «Crear cuenta» (sería un bucle)", () => {
    expect(volverSeguro("/entrar")).toBeNull();
    expect(volverSeguro("/registro?x=1")).toBeNull();
  });
});

describe("rutaEntrar", () => {
  it("lleva la ruta actual para volver", () => {
    expect(rutaEntrar("/sesion/abc")).toBe("/entrar?volver=%2Fsesion%2Fabc");
  });

  it("sin ruta, desde el inicio o con una ruta no válida: /entrar a secas", () => {
    expect(rutaEntrar()).toBe("/entrar");
    expect(rutaEntrar("/")).toBe("/entrar");
    expect(rutaEntrar("//malo.example")).toBe("/entrar");
  });
});

describe("destinoTrasEntrar", () => {
  it("vuelve a donde estaba o al inicio", () => {
    expect(destinoTrasEntrar("/perfiles/1")).toBe("/perfiles/1");
    expect(destinoTrasEntrar("https://malo.example")).toBe("/");
    expect(destinoTrasEntrar(null)).toBe("/");
  });
});

describe("esRutaPublica", () => {
  it("solo «Entrar» y «Crear cuenta»", () => {
    expect(esRutaPublica("/entrar?volver=%2F")).toBe(true);
    expect(esRutaPublica("/registro")).toBe(true);
    expect(esRutaPublica("/")).toBe(false);
    expect(esRutaPublica("/entrarx")).toBe(false);
  });
});

describe("salir", () => {
  it("tras anunciar la salida, durante unos segundos los 401 no redirigen con `volver`", () => {
    expect(estaSaliendo(1_000)).toBe(false);
    anunciarSalida(1_000);
    expect(estaSaliendo(1_000)).toBe(true);
    expect(estaSaliendo(3_999)).toBe(true);
    expect(estaSaliendo(4_000)).toBe(false);
  });
});