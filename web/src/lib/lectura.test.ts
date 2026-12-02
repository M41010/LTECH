import { describe, expect, it } from "vitest";
import { MAX_PARTES_LECTURA, partesParaLeer, textoParaLeer, trocearTexto } from "./lectura";

describe("textoParaLeer", () => {
  it("quita el énfasis y las marcas de Markdown, y pone punto a títulos y elementos de lista", () => {
    const md = [
      "## Saludos y presentaciones",
      "",
      "**Objetivo:** presentarte.",
      "",
      "- *Hello, I'm Ana* — Hola, soy Ana",
      "- Nice to meet you!",
      "1. Completa la frase",
    ].join("\n");
    expect(textoParaLeer(md)).toBe(
      ["Saludos y presentaciones.", "Objetivo: presentarte.", "Hello, I'm Ana — Hola, soy Ana.", "Nice to meet you!", "Completa la frase."].join("\n"),
    );
  });

  it("no lee los plegables (las soluciones)", () => {
    const md = "### Ejercicios\n1. Saluda\n<details>\n<summary>Soluciones</summary>\n\n1. Hello!\n</details>\n\nY ahora, el diálogo.";
    expect(textoParaLeer(md)).toBe("Ejercicios.\nSaluda.\nY ahora, el diálogo.");
  });

  it("junta las líneas de un párrafo y quita caracteres de control y restos de marcas", () => {
    expect(textoParaLeer("Hi there\nhow are you?\u0007 `code` **sin cerrar")).toBe("Hi there how are you? code sin cerrar");
  });

  it("un texto sin nada que leer queda vacío", () => {
    expect(textoParaLeer("<details>\nsolo soluciones\n</details>")).toBe("");
  });
});

describe("trocearTexto", () => {
  it("junta frases enteras mientras quepan", () => {
    expect(trocearTexto("One. Two two. Three three three.", 15)).toEqual(["One. Two two.", "Three three", "three."]);
    expect(trocearTexto("Hola. ¿Qué tal? Bien.", 100)).toEqual(["Hola. ¿Qué tal? Bien."]);
  });

  it("corta en cada salto de línea y nunca pasa del máximo", () => {
    const texto = `${"palabra ".repeat(300)}\nFin.`;
    const partes = trocearTexto(texto, 100);
    expect(partes.every((p) => p.length <= 100)).toBe(true);
    expect(partes.join(" ").replace(/\s+/g, " ")).toBe(texto.replace(/\s+/g, " ").trim());
  });

  it("una palabra más larga que el máximo se corta a cuchillo", () => {
    expect(trocearTexto("a bbbbbbbbbb c", 4)).toEqual(["a", "bbbb", "bbbb", "bb c"]);
  });

  it("rechaza un máximo menor que 1", () => {
    expect(() => trocearTexto("hola", 0)).toThrow();
  });
});

describe("partesParaLeer", () => {
  it("recorta a MAX_PARTES_LECTURA y lo dice", () => {
    const largo = Array.from({ length: 40 }, (_, i) => `Frase número ${i} con algo de texto para ocupar sitio.`).join(" ");
    const { partes, recortado } = partesParaLeer(largo, 100);
    expect(partes).toHaveLength(MAX_PARTES_LECTURA);
    expect(recortado).toBe(true);
    expect(partesParaLeer("Hola.", 100)).toEqual({ partes: ["Hola."], recortado: false });
  });
});
