import { describe, expect, it } from "vitest";
import { carpetaDelGrabador, esGrabacionPropia, EXTENSION_GRABACION, nombreGrabacion, PREFIJO_GRABACION } from "./temporales";

describe("carpetaDelGrabador", () => {
  it("es la de expo-audio en cada sistema", () => {
    expect(carpetaDelGrabador("android")).toBe("Audio");
    expect(carpetaDelGrabador("ios")).toBe("ExpoAudio");
  });

  it("no hay en la web ni en otros sistemas", () => {
    expect(carpetaDelGrabador("web")).toBeNull();
    expect(carpetaDelGrabador("windows")).toBeNull();
  });
});

describe("nombreGrabacion", () => {
  it("lleva el prefijo, la hora y el contador", () => {
    expect(nombreGrabacion(1_700_000_000_000, 3)).toBe(`${PREFIJO_GRABACION}1700000000000-3`);
  });

  it("no lleva nada que el grabador rechace", () => {
    const nombre = nombreGrabacion(1.5, -2);
    expect(nombre).toBe(`${PREFIJO_GRABACION}1-0`);
    expect(nombre).not.toMatch(/[/\\]|\.\./);
  });

  it("cada grabación tiene un nombre distinto", () => {
    expect(nombreGrabacion(10, 1)).not.toBe(nombreGrabacion(10, 2));
  });

  it("lo que graba la app se reconoce al barrer", () => {
    expect(esGrabacionPropia(nombreGrabacion(Date.now(), 1) + EXTENSION_GRABACION)).toBe(true);
  });
});

describe("esGrabacionPropia", () => {
  it("reconoce las grabaciones de la app y las de antes (nombre por defecto de expo-audio)", () => {
    expect(esGrabacionPropia("ltech-voz-1700000000000-1.m4a")).toBe(true);
    expect(esGrabacionPropia("recording-6F9619FF-8B86-D011-B42D-00C04FC964FF.m4a")).toBe(true);
    expect(esGrabacionPropia("ltech-voz-1-1.M4A")).toBe(true);
  });

  it("deja lo demás", () => {
    expect(esGrabacionPropia("ltech-voz-1-1.wav")).toBe(false);
    expect(esGrabacionPropia("recording-1.ogg")).toBe(false);
    expect(esGrabacionPropia("otra-cosa.m4a")).toBe(false);
    expect(esGrabacionPropia("ltech-voz-1-1.m4a.part")).toBe(false);
    expect(esGrabacionPropia("")).toBe(false);
  });
});
