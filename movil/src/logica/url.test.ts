import { describe, expect, it } from "vitest";
import { normalizarUrlApi } from "./url";

const dev = { desarrollo: true };
const pro = { desarrollo: false };

describe("dirección del servidor", () => {
  it("normaliza: esquema, barras y /api finales, mayúsculas del anfitrión", () => {
    expect(normalizarUrlApi(" 192.168.1.20:3300 ", dev)).toEqual({ ok: true, url: "http://192.168.1.20:3300" });
    expect(normalizarUrlApi("http://192.168.1.20:3300/api/", dev)).toEqual({ ok: true, url: "http://192.168.1.20:3300" });
    expect(normalizarUrlApi("HTTPS://LTECH.Example.org//", pro)).toEqual({ ok: true, url: "https://ltech.example.org" });
    expect(normalizarUrlApi("https://casa.example/ltech/", pro)).toEqual({ ok: true, url: "https://casa.example/ltech" });
    expect(normalizarUrlApi("ltech.example.org", pro)).toEqual({ ok: true, url: "https://ltech.example.org" });
    expect(normalizarUrlApi("http://[::1]:3300", dev)).toEqual({ ok: true, url: "http://[::1]:3300" });
  });

  it("fuera de desarrollo, solo https", () => {
    expect(normalizarUrlApi("http://192.168.1.20:3300", pro)).toMatchObject({ ok: false, mensaje: expect.stringContaining("https://") });
  });

  it("rechaza lo que no es una dirección: vacía, otros esquemas, credenciales, consultas, puertos imposibles", () => {
    for (const texto of ["", "ftp://x.org", "http://usuario:clave@x.org", "http://x.org/?a=1", "http://x .org", "http://x.org:99999", "javascript:alert(1)"]) {
      expect(normalizarUrlApi(texto, dev).ok, texto).toBe(false);
    }
  });
});
