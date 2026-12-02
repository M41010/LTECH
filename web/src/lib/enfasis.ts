/**
 * Énfasis simple en los mensajes del tutor: `*cursiva*` y `**negrita**`, nada más. Núcleo compartido
 * (ADR 0002): la web y la app lo pintan cada una a su manera a partir de estos segmentos, sin interpretar
 * nunca HTML (el texto del tutor se trata siempre como texto).
 *
 * Reglas, parecidas a las de Markdown para no sorprender:
 * - El marcador de apertura va pegado a un carácter que no es espacio, y el de cierre también: `2 * 3 * 4`
 *   no es cursiva.
 * - La cursiva no cruza saltos de línea; la negrita sí puede (un párrafo resaltado entero).
 * - Dentro de una negrita puede haber cursiva (`**muy *poco* claro**`), no al revés.
 * - Un marcador sin pareja se queda tal cual. Mientras llega el streaming, `**hola` se ve con sus
 *   asteriscos hasta que llega el cierre: es un instante y no rompe nada.
 */

export type Segmento =
  | { tipo: "texto"; texto: string }
  | { tipo: "cursiva"; texto: string }
  | { tipo: "negrita"; hijos: Segmento[] };

/** `**…**` o `*…*`, con el contenido pegado a los marcadores. Grupo 1: negrita; grupo 2: cursiva. */
const PATRON_ENFASIS = /\*\*(?=[^\s*])([\s\S]*?[^\s*])\*\*|\*(?=[^\s*])([^*\n]*?[^\s*])\*/g;

const PATRON_CURSIVA = /\*(?=[^\s*])([^*\n]*?[^\s*])\*/g;

function anadirTexto(destino: Segmento[], texto: string): void {
  if (texto === "") return;
  const ultimo = destino[destino.length - 1];
  if (ultimo?.tipo === "texto") ultimo.texto += texto;
  else destino.push({ tipo: "texto", texto });
}

function soloCursiva(texto: string): Segmento[] {
  const segmentos: Segmento[] = [];
  let desde = 0;
  for (const coincidencia of texto.matchAll(PATRON_CURSIVA)) {
    const indice = coincidencia.index ?? 0;
    anadirTexto(segmentos, texto.slice(desde, indice));
    segmentos.push({ tipo: "cursiva", texto: coincidencia[1] ?? "" });
    desde = indice + coincidencia[0].length;
  }
  anadirTexto(segmentos, texto.slice(desde));
  return segmentos;
}

/** Parte el texto en segmentos de texto normal, cursiva y negrita (con cursiva dentro). */
export function partirEnfasis(texto: string): Segmento[] {
  const segmentos: Segmento[] = [];
  let desde = 0;
  for (const coincidencia of texto.matchAll(PATRON_ENFASIS)) {
    const indice = coincidencia.index ?? 0;
    anadirTexto(segmentos, texto.slice(desde, indice));
    const [, negrita, cursiva] = coincidencia;
    if (negrita !== undefined) segmentos.push({ tipo: "negrita", hijos: soloCursiva(negrita) });
    else segmentos.push({ tipo: "cursiva", texto: cursiva ?? "" });
    desde = indice + coincidencia[0].length;
  }
  anadirTexto(segmentos, texto.slice(desde));
  return segmentos;
}

/** El texto sin marcadores (para lectores de pantalla, avisos o vistas previas). */
export function textoPlano(texto: string): string {
  const aplanar = (lista: Segmento[]): string =>
    lista.map((s) => (s.tipo === "negrita" ? aplanar(s.hijos) : s.texto)).join("");
  return aplanar(partirEnfasis(texto));
}
