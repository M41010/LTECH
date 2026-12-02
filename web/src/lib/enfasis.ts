/**
 * Énfasis simple en los mensajes del tutor: `*cursiva*` y `**negrita**`, nada más. Núcleo compartido
 * (ADR 0002): la web y la app lo pintan cada una a su manera a partir de estos segmentos, sin interpretar
 * nunca HTML (el texto del tutor se trata siempre como texto).
 *
 * Reglas, parecidas a las de Markdown para no sorprender:
 * - El marcador de apertura va pegado a un carácter que no es espacio, y el de cierre también: `2 * 3 * 4`
 *   no es cursiva.
 * - La cursiva no cruza saltos de línea; la negrita sí puede (un párrafo resaltado entero).
 * - Se pueden anidar una vez: cursiva dentro de negrita (`**muy *poco* claro**`) y negrita dentro de
 *   cursiva, que es como corrige el tutor: `*(Small fix: "we **found** it", not "we have found it".)*`.
 * - Un marcador sin pareja se queda tal cual. Mientras llega el streaming, `**hola` se ve con sus
 *   asteriscos hasta que llega el cierre: es un instante y no rompe nada.
 */

export type Segmento =
  | { tipo: "texto"; texto: string }
  | { tipo: "cursiva"; hijos: Segmento[] }
  | { tipo: "negrita"; hijos: Segmento[] };

const NEGRITA = String.raw`\*\*(?=[^\s*])([\s\S]*?[^\s*])\*\*`;
/** Negrita que puede ir dentro de una cursiva: sin saltos de línea. */
const NEGRITA_EN_LINEA = String.raw`\*\*(?=[^\s*])[^*\n]*?[^\s*]\*\*`;
const CURSIVA = String.raw`\*(?=[^\s*])((?:${NEGRITA_EN_LINEA}|[^*\n])*?[^\s*])\*`;
const CURSIVA_SIMPLE = String.raw`\*(?=[^\s*])([^*\n]*?[^\s*])\*`;

/** Grupo 1: negrita; grupo 2: cursiva. */
const PATRON_ENFASIS = new RegExp(`${NEGRITA}|${CURSIVA}`, "g");
const PATRON_SOLO_CURSIVA = new RegExp(CURSIVA_SIMPLE, "g");
const PATRON_SOLO_NEGRITA = new RegExp(NEGRITA, "g");

function anadirTexto(destino: Segmento[], texto: string): void {
  if (texto === "") return;
  const ultimo = destino[destino.length - 1];
  if (ultimo?.tipo === "texto") ultimo.texto += texto;
  else destino.push({ tipo: "texto", texto });
}

/** Recorre el texto con `patron` y convierte cada coincidencia con `crear`. */
function partir(texto: string, patron: RegExp, crear: (coincidencia: RegExpMatchArray) => Segmento): Segmento[] {
  const segmentos: Segmento[] = [];
  let desde = 0;
  for (const coincidencia of texto.matchAll(patron)) {
    const indice = coincidencia.index ?? 0;
    anadirTexto(segmentos, texto.slice(desde, indice));
    segmentos.push(crear(coincidencia));
    desde = indice + coincidencia[0].length;
  }
  anadirTexto(segmentos, texto.slice(desde));
  return segmentos;
}

const soloTexto = (texto: string): Segmento[] => (texto === "" ? [] : [{ tipo: "texto", texto }]);

/** Parte el texto en segmentos de texto normal, cursiva y negrita (con un nivel de anidamiento). */
export function partirEnfasis(texto: string): Segmento[] {
  return partir(texto, PATRON_ENFASIS, ([, negrita, cursiva]) =>
    negrita !== undefined
      ? {
          tipo: "negrita",
          hijos: partir(negrita, PATRON_SOLO_CURSIVA, ([, c]) => ({ tipo: "cursiva", hijos: soloTexto(c ?? "") })),
        }
      : {
          tipo: "cursiva",
          hijos: partir(cursiva ?? "", PATRON_SOLO_NEGRITA, ([, n]) => ({ tipo: "negrita", hijos: soloTexto(n ?? "") })),
        },
  );
}

/** El texto sin marcadores (para lectores de pantalla, avisos o vistas previas). */
export function textoPlano(texto: string): string {
  const aplanar = (lista: Segmento[]): string => lista.map((s) => (s.tipo === "texto" ? s.texto : aplanar(s.hijos))).join("");
  return aplanar(partirEnfasis(texto));
}
