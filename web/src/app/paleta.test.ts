import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { clasesBoton, type TamanoBoton } from "@/componentes/Boton";

vi.mock("next/link", () => ({ default: () => null }));

/**
 * Contraste de la paleta de `globals.css` en los dos modos (WCAG 2.2): texto ≥ 4,5:1 (1.4.3) y bordes o rellenos que
 * hacen falta para reconocer un control ≥ 3:1 (1.4.11). Si alguien cambia un color, esta prueba lo dice.
 */
const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

function variables(bloque: string): Record<string, string> {
  return Object.fromEntries([...bloque.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1] as string, m[2] as string]));
}

const [parteClara = "", resto = ""] = css.split("@media (prefers-color-scheme: dark)");
const claro = variables(parteClara);
const oscuro = { ...claro, ...variables(resto.split("@theme")[0] ?? "") };

function luminancia(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** [delante, detrás] de texto que se usa en la web. */
const TEXTO: [string, string][] = [
  ["tinta", "fondo"],
  ["tinta", "hundido"],
  ["tinta", "peligro-suave"],
  ["tinta-suave", "fondo"],
  ["tinta-suave", "superficie"],
  ["tinta-suave", "hundido"],
  ["tinta-suave", "acento-suave"],
  ["acento-tinta", "fondo"],
  ["acento-tinta", "superficie"],
  ["acento-tinta", "acento-suave"],
  ["sobre-acento", "acento"],
  ["sobre-acento", "acento-tinta"],
  ["superficie", "peligro"],
  ["peligro", "superficie"],
  ["peligro", "peligro-suave"],
  ["exito", "superficie"],
  ["exito", "exito-suave"],
  ["aviso", "superficie"],
  ["aviso", "aviso-suave"],
  ["resalte-tinta", "resalte"],
];

/** Bordes y rellenos de controles: campos, caja del chat, interruptor apagado, el acento de lo marcado. */
const CONTROLES: [string, string][] = [
  ["borde-control", "fondo"],
  ["borde-control", "superficie"],
  ["borde-control", "hundido"],
  ["acento", "fondo"],
  ["acento", "superficie"],
];

describe("Contraste de la paleta", () => {
  for (const [modo, paleta] of [
    ["claro", claro],
    ["oscuro", oscuro],
  ] as const) {
    it.each(TEXTO)(`modo ${modo}: texto %s sobre %s llega a 4,5:1`, (delante, detras) => {
      expect(contraste(paleta[delante] as string, paleta[detras] as string)).toBeGreaterThanOrEqual(4.5);
    });
    it.each(CONTROLES)(`modo ${modo}: control %s sobre %s llega a 3:1`, (delante, detras) => {
      expect(contraste(paleta[delante] as string, paleta[detras] as string)).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("Tamaño de los botones", () => {
  it.each(["pequeno", "normal", "grande"] as TamanoBoton[])("el botón %s mide al menos 44 px de alto en móvil", (tamano) => {
    // La clase sin prefijo es la del móvil; solo `sm:pointer-fine:` (pantalla ancha y ratón) puede bajarla.
    const clases = clasesBoton("primario", tamano).split(/\s+/);
    const base = clases.find((c) => /^min-h-\d+$/.test(c));
    expect(Number(base?.slice("min-h-".length))).toBeGreaterThanOrEqual(11);
    expect(clases.filter((c) => c.includes("min-h-") && c !== base).every((c) => c.startsWith("sm:pointer-fine:"))).toBe(true);
  });
});
