import { describe, expect, it } from "vitest";
import { partirBloques, RESUMEN_POR_DEFECTO, type Bloque } from "./markdown";

const p = (texto: string): Bloque => ({ tipo: "parrafo", texto });

describe("partirBloques", () => {
  it("un mensaje normal del tutor es un párrafo y conserva los saltos de línea", () => {
    expect(partirBloques("Ciao!\nCome stai? *(Piccola correzione: «sono andato».)*")).toEqual([
      p("Ciao!\nCome stai? *(Piccola correzione: «sono andato».)*"),
    ]);
    expect(partirBloques("")).toEqual([]);
    expect(partirBloques("Uno.\n\n\nDos.\r\nTres.")).toEqual([p("Uno."), p("Dos.\nTres.")]);
  });

  it("encabezados del 1 al 4", () => {
    expect(partirBloques("## Saludos\n### Ejemplos ###\n#### C#\n##### cinco\n#sin espacio")).toEqual([
      { tipo: "titulo", nivel: 2, texto: "Saludos" },
      { tipo: "titulo", nivel: 3, texto: "Ejemplos" },
      { tipo: "titulo", nivel: 4, texto: "C#" },
      p("##### cinco\n#sin espacio"),
    ]);
  });

  it("listas con y sin orden, con continuación sangrada", () => {
    expect(partirBloques("- *Ciao* — hola\n* Buongiorno\n  (formal)\n\n3. Tres\n4) Cuatro")).toEqual([
      { tipo: "lista", ordenada: false, inicio: 1, elementos: ["*Ciao* — hola", "Buongiorno\n(formal)"] },
      { tipo: "lista", ordenada: true, inicio: 3, elementos: ["Tres", "Cuatro"] },
    ]);
  });

  it("una línea en blanco entre elementos no corta la lista; un párrafo, sí", () => {
    expect(partirBloques("1. Uno\n\n2. Dos\n\nFin.\n\n- a")).toEqual([
      { tipo: "lista", ordenada: true, inicio: 1, elementos: ["Uno", "Dos"] },
      p("Fin."),
      { tipo: "lista", ordenada: false, inicio: 1, elementos: ["a"] },
    ]);
  });

  it("una lista cambia de tipo en un bloque nuevo y corta el párrafo anterior", () => {
    expect(partirBloques("Ejercicios:\n1. Uno\n- suelto")).toEqual([
      p("Ejercicios:"),
      { tipo: "lista", ordenada: true, inicio: 1, elementos: ["Uno"] },
      { tipo: "lista", ordenada: false, inicio: 1, elementos: ["suelto"] },
    ]);
  });

  it("lo que solo parece una lista es texto: énfasis al principio o un número en mitad del párrafo", () => {
    expect(partirBloques("*Bene!* Continua.")).toEqual([p("*Bene!* Continua.")]);
    expect(partirBloques("**Objetivo:** saludar.")).toEqual([p("**Objetivo:** saludar.")]);
    expect(partirBloques("Nací en\n1985. Luego vine.")).toEqual([p("Nací en\n1985. Luego vine.")]);
  });

  it("plegables: las soluciones, con su título y sus bloques dentro", () => {
    const texto = "### Ejercicios\n\n1. Uno\n\n<details>\n<summary>Soluciones</summary>\n\n1. Io mi chiamo Manuel.\n2. Ciao!\n\n</details>\n\nSigue.";
    expect(partirBloques(texto)).toEqual([
      { tipo: "titulo", nivel: 3, texto: "Ejercicios" },
      { tipo: "lista", ordenada: true, inicio: 1, elementos: ["Uno"] },
      {
        tipo: "plegable",
        resumen: "Soluciones",
        bloques: [{ tipo: "lista", ordenada: true, inicio: 1, elementos: ["Io mi chiamo Manuel.", "Ciao!"] }],
      },
      p("Sigue."),
    ]);
  });

  it("un plegable sin título usa uno por defecto; sin cierre, llega hasta el final; no se anidan", () => {
    expect(partirBloques("<DETAILS>\nDentro\n<details>\nmás")).toEqual([
      { tipo: "plegable", resumen: RESUMEN_POR_DEFECTO, bloques: [p("Dentro\n<details>\nmás")] },
    ]);
  });

  it("nunca interpreta HTML: las etiquetas en mitad del texto, o cualquier otra, son texto", () => {
    expect(partirBloques('Mira <details> esto\n<script>alert(1)</script>\n<img src=x onerror="x">')).toEqual([
      p('Mira <details> esto\n<script>alert(1)</script>\n<img src=x onerror="x">'),
    ]);
    expect(partirBloques("</details>\n<summary>suelto</summary>")).toEqual([p("</details>\n<summary>suelto</summary>")]);
  });
});
