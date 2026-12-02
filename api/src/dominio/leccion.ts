/**
 * La lección del día como texto (lógica pura): convierte la salida estructurada de `leccion/vN` en el primer mensaje
 * del tutor, en el subconjunto de Markdown que pinta la web (`web/src/lib/markdown.ts`): títulos, listas, negrita,
 * cursiva y las soluciones plegadas entre `<details>` y `</details>`.
 *
 * El texto viene del modelo: se limpia lo que podría romper esa estructura (saltos de línea dentro de un elemento
 * de lista, líneas que abrirían o cerrarían un plegable, asteriscos sueltos dentro de una cursiva). No hay riesgo
 * de HTML: la web nunca lo interpreta, solo reconoce esas líneas exactas.
 */
import type { Leccion } from "../ia/esquemas.js";

/** Etiquetas de plegable que la web reconoce como estructura: fuera del sitio que les toca, se quitan. */
const ETIQUETAS_PLEGABLE = /<\/?\s*(?:details|summary)\b[^>]*>/gi;

/** Para un elemento de lista o una línea: sin saltos de línea ni espacios repetidos, sin etiquetas de plegable. */
export function enUnaLinea(texto: string): string {
  return texto.replace(ETIQUETAS_PLEGABLE, "").replace(/\s+/g, " ").trim();
}

/** Para ir dentro de `*…*`: además, sin asteriscos (cerrarían la cursiva antes de tiempo). */
const enCursiva = (texto: string): string => `*${enUnaLinea(texto).replace(/\*/g, "")}*`;

/** Un bloque de varios párrafos (la explicación): conserva los saltos de línea, sin plegables ni líneas en blanco de más. */
export function enBloque(texto: string): string {
  return texto
    .replace(/\r\n?/g, "\n")
    .replace(ETIQUETAS_PLEGABLE, "")
    .split("\n")
    .map((linea) => linea.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Título de la sección de soluciones (lo que se ve con el plegable cerrado). */
export const TITULO_SOLUCIONES = "Soluciones";

/** El primer mensaje del tutor en una lección. */
export function formatearLeccion(leccion: Leccion): string {
  const partes: string[] = [
    `## ${enUnaLinea(leccion.titulo)}`,
    `**Objetivo:** ${enUnaLinea(leccion.objetivo)}`,
    "### Explicación",
    enBloque(leccion.explicacion),
    "### Ejemplos",
    leccion.ejemplos.map((e) => `- ${enCursiva(e.texto)} — ${enUnaLinea(e.traduccion)}`).join("\n"),
    "### Ejercicios",
    leccion.ejercicios.map((e, i) => `${i + 1}. ${enUnaLinea(e.enunciado)}`).join("\n"),
    [
      "<details>",
      `<summary>${TITULO_SOLUCIONES}</summary>`,
      "",
      leccion.ejercicios.map((e, i) => `${i + 1}. ${enUnaLinea(e.solucion)}`).join("\n"),
      "",
      "</details>",
    ].join("\n"),
  ];
  if (leccion.dialogo.length) {
    partes.push(
      "### Diálogo para practicar",
      leccion.dialogo.map((r) => `- **${enUnaLinea(r.quien).replace(/\*/g, "")}:** ${enUnaLinea(r.texto)}`).join("\n"),
    );
  }
  partes.push("### Tus errores", enBloque(leccion.conexionErrores), enBloque(leccion.propuesta));
  return partes.join("\n\n");
}
