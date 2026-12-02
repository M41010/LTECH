/**
 * Texto de un mensaje del tutor preparado para leerlo en voz alta (síntesis de voz, ADR 0013). Núcleo compartido
 * (ADR 0002): la API lo usa antes de llamar al servicio de voz y la app podrá usarlo igual.
 *
 * - Se quitan las marcas de Markdown y de énfasis (`#`, `**`, `*`, viñetas): el sintetizador las leería o haría
 *   pausas raras.
 * - Los plegables (`<details>`) no se leen: son las soluciones de los ejercicios, ocultas a propósito.
 * - Cada título y cada elemento de una lista acaba en punto si no lleva ya puntuación, para que haya pausa.
 * - Se trocea en partes de como mucho `max` caracteres por frases (y, si una frase no cabe, por palabras): el
 *   servicio de voz tiene un límite por petición y una parte corta empieza a sonar antes.
 */
import { textoPlano } from "./enfasis";
import { type Bloque, partirBloques } from "./markdown";

/** Caracteres por parte: por debajo del límite del servicio de voz (`VOZ_MAX_CARACTERES`, 1000 por defecto). */
export const MAX_CARACTERES_PARTE = 800;

/** Partes como mucho de un mensaje: lo que pase de ahí no se lee (una lección larga ronda las 6–8). */
export const MAX_PARTES_LECTURA = 12;

const PUNTUACION_FINAL = /[.!?…:;,]["'»”’)\]]*$/u;

/** Caracteres de control (salvo el salto de línea) y restos de marcas que no se deben leer. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
const RESTOS_MARCAS = /[*`~_#|<>]+/g;

function conPunto(texto: string): string {
  const limpio = texto.trim();
  return limpio === "" || PUNTUACION_FINAL.test(limpio) ? limpio : `${limpio}.`;
}

function limpiarLinea(texto: string): string {
  return textoPlano(texto).replace(CONTROL, " ").replace(RESTOS_MARCAS, " ").replace(/[ \t]+/g, " ").trim();
}

function lineasDeBloque(bloque: Bloque): string[] {
  switch (bloque.tipo) {
    case "titulo":
      return [conPunto(limpiarLinea(bloque.texto))];
    case "parrafo":
      return [bloque.texto.split("\n").map(limpiarLinea).filter(Boolean).join(" ")];
    case "lista":
      return bloque.elementos.map((e) => conPunto(e.split("\n").map(limpiarLinea).filter(Boolean).join(" ")));
    case "plegable":
      return [];
  }
}

/** El mensaje en texto llano para leerlo: una línea por bloque, sin marcas ni soluciones plegadas. */
export function textoParaLeer(markdown: string): string {
  return partirBloques(markdown)
    .flatMap(lineasDeBloque)
    .filter((linea) => linea !== "")
    .join("\n");
}

/** Frases (cortando tras `.`, `!`, `?`, `…`, `:` o `;`, y en cada salto de línea). */
function frases(texto: string): string[] {
  return texto
    .split(/\n+|(?<=[.!?…:;]["'»”’)\]]*)\s+/u)
    .map((f) => f.trim())
    .filter(Boolean);
}

/** Una frase demasiado larga, en trozos de como mucho `max` por palabras (o a cuchillo si una palabra no cabe). */
function partirFrase(frase: string, max: number): string[] {
  const trozos: string[] = [];
  let actual = "";
  for (const palabra of frase.split(/\s+/)) {
    if (palabra.length > max) {
      if (actual) trozos.push(actual);
      actual = "";
      for (let i = 0; i < palabra.length; i += max) trozos.push(palabra.slice(i, i + max));
      continue;
    }
    const junto = actual ? `${actual} ${palabra}` : palabra;
    if (junto.length > max) {
      trozos.push(actual);
      actual = palabra;
    } else {
      actual = junto;
    }
  }
  if (actual) trozos.push(actual);
  return trozos;
}

/** Parte el texto en trozos de como mucho `max` caracteres, juntando frases enteras siempre que quepan. */
export function trocearTexto(texto: string, max = MAX_CARACTERES_PARTE): string[] {
  if (max < 1) throw new Error("max debe ser al menos 1");
  const partes: string[] = [];
  let actual = "";
  for (const frase of frases(texto)) {
    for (const trozo of frase.length > max ? partirFrase(frase, max) : [frase]) {
      const junto = actual ? `${actual} ${trozo}` : trozo;
      if (junto.length > max) {
        partes.push(actual);
        actual = trozo;
      } else {
        actual = junto;
      }
    }
  }
  if (actual) partes.push(actual);
  return partes;
}

/** Las partes que se leen de un mensaje del tutor (como mucho `MAX_PARTES_LECTURA`) y si se ha recortado. */
export function partesParaLeer(markdown: string, max = MAX_CARACTERES_PARTE): { partes: string[]; recortado: boolean } {
  const todas = trocearTexto(textoParaLeer(markdown), max);
  return { partes: todas.slice(0, MAX_PARTES_LECTURA), recortado: todas.length > MAX_PARTES_LECTURA };
}
