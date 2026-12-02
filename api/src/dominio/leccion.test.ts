import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { esquemaLeccion, type Leccion } from "../ia/esquemas.js";
import { candidatosEstructurados } from "../ia/falso.js";
import { enBloque, enUnaLinea, formatearLeccion, TITULO_SOLUCIONES } from "./leccion.js";

const LECCION: Leccion = {
  titulo: "Saludos y presentaciones",
  objetivo: "Presentarte y saludar.",
  explicacion: "Primera idea.\n\n\n\nSegunda idea con **negrita**.\n- Una lista\n- de dos",
  ejemplos: [
    { texto: "Ciao, mi chiamo Ana.", traduccion: "Hola, me llamo Ana." },
    { texto: "Buon*giorno*!", traduccion: "¡Buenos días!" },
  ],
  ejercicios: [
    { enunciado: "Completa: «Io ___ Manuel».", solucion: "Io mi chiamo Manuel." },
    { enunciado: "Dos\nlíneas", solucion: "</details> sin cerrar nada" },
    { enunciado: "Saluda.", solucion: "Ciao!" },
  ],
  dialogo: [
    { quien: "Giulia", texto: "Ciao!" },
    { quien: "Tú", texto: "Ciao Giulia." },
  ],
  conexionErrores: "Ojo con *essere*.",
  propuesta: "Contesta aquí a los ejercicios.",
};

describe("lección del día como texto", () => {
  it("tiene objetivo, explicación, ejemplos, ejercicios, soluciones plegadas, diálogo y errores", () => {
    const texto = formatearLeccion(LECCION);
    assert.ok(texto.startsWith("## Saludos y presentaciones\n\n**Objetivo:** Presentarte y saludar."));
    for (const titulo of ["### Explicación", "### Ejemplos", "### Ejercicios", "### Diálogo para practicar", "### Tus errores"]) {
      assert.ok(texto.includes(`\n${titulo}\n`), titulo);
    }
    assert.match(texto, /- \*Ciao, mi chiamo Ana\.\* — Hola, me llamo Ana\./);
    assert.match(texto, /^1\. Completa: «Io ___ Manuel»\.$/m);
    assert.match(texto, /^2\. Dos líneas$/m, "un enunciado en una sola línea");
    assert.match(texto, /- \*\*Giulia:\*\* Ciao!/);
    assert.ok(texto.endsWith("Contesta aquí a los ejercicios."));
  });

  it("las soluciones van aparte, en un único plegable, después de los enunciados", () => {
    const texto = formatearLeccion(LECCION);
    assert.equal(texto.match(/^<details>$/gm)?.length, 1);
    assert.equal(texto.match(/^<\/details>$/gm)?.length, 1, "la solución no puede cerrar el plegable");
    const inicio = texto.indexOf("<details>");
    const fin = texto.indexOf("</details>");
    assert.ok(texto.indexOf("1. Completa") < inicio);
    const soluciones = texto.slice(inicio, fin);
    assert.match(soluciones, new RegExp(`<summary>${TITULO_SOLUCIONES}</summary>`));
    assert.match(soluciones, /^1\. Io mi chiamo Manuel\.$/m);
    assert.match(soluciones, /^2\. sin cerrar nada$/m);
    assert.ok(!texto.slice(0, inicio).includes("Io mi chiamo Manuel"), "la solución no aparece antes del plegable");
  });

  it("sin diálogo, no hay sección de diálogo", () => {
    assert.ok(!formatearLeccion({ ...LECCION, dialogo: [] }).includes("Diálogo"));
  });

  it("limpia lo que rompería la estructura", () => {
    assert.equal(enUnaLinea("  a\n\nb  <summary>x</summary> c "), "a b x c");
    assert.equal(enBloque("a\r\n\n\n\nb  \n<details open>c"), "a\n\nb\nc");
    assert.match(formatearLeccion(LECCION), /- \*Buongiorno!\* — ¡Buenos días!/, "sin asteriscos dentro de la cursiva");
  });

  it("la lección del proveedor falso es válida y se puede formatear", () => {
    const leccion = candidatosEstructurados("profesor experto de italiano").map((c) => esquemaLeccion.safeParse(c)).find((r) => r.success);
    assert.ok(leccion?.success);
    assert.match(formatearLeccion(leccion.data), /Mi chiamo Manuel/);
  });
});
