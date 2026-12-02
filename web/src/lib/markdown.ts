/**
 * Un subconjunto seguro de Markdown para los mensajes del tutor (la lección del día, sobre todo). Núcleo compartido
 * (ADR 0002): parte el texto en bloques y cada interfaz los pinta a su manera; el énfasis dentro de cada línea lo
 * resuelve `enfasis.ts`. Nunca se interpreta HTML: el texto se trata siempre como texto.
 *
 * Bloques que se reconocen (todo lo demás es un párrafo):
 * - Encabezados: `# `, `## `, `### ` o `#### ` al principio de la línea.
 * - Listas: `- ` o `* ` (sin orden) y `1. ` o `1) ` (con orden; se respeta el primer número). Una línea sangrada
 *   justo debajo de un elemento sigue ese elemento; una línea en blanco entre dos elementos no corta la lista.
 * - Plegables: una línea que es exactamente `<details>`, opcionalmente seguida de `<summary>título</summary>`, hasta
 *   una línea `</details>`. Son las soluciones de los ejercicios. Dentro puede haber cualquier otro bloque, pero no
 *   otro plegable. Si falta el cierre, el plegable llega hasta el final.
 * - Párrafos: líneas seguidas sin una en blanco en medio; los saltos de línea se conservan.
 *
 * Esas tres etiquetas solo cuentan como línea entera: en mitad de una frase son texto, como cualquier otra.
 */

export type Bloque =
  | { tipo: "parrafo"; texto: string }
  | { tipo: "titulo"; nivel: 1 | 2 | 3 | 4; texto: string }
  | { tipo: "lista"; ordenada: boolean; inicio: number; elementos: string[] }
  | { tipo: "plegable"; resumen: string; bloques: Bloque[] };

const TITULO = /^(#{1,4})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const ELEMENTO_SIN_ORDEN = /^[-*][ \t]+(.*)$/;
const ELEMENTO_CON_ORDEN = /^(\d{1,9})[.)][ \t]+(.*)$/;
const ABRE_PLEGABLE = /^<details>$/i;
const CIERRA_PLEGABLE = /^<\/details>$/i;
const RESUMEN = /^<summary>(.*)<\/summary>$/i;
const SANGRADA = /^(?: {2,}|\t)\S/;

/** Título de un plegable sin `<summary>`. */
export const RESUMEN_POR_DEFECTO = "Ver más";

type Elemento = { ordenada: boolean; numero: number; texto: string };

function elementoDeLista(linea: string): Elemento | null {
  const sinOrden = ELEMENTO_SIN_ORDEN.exec(linea);
  if (sinOrden) return { ordenada: false, numero: 1, texto: sinOrden[1] ?? "" };
  const conOrden = ELEMENTO_CON_ORDEN.exec(linea);
  if (conOrden) return { ordenada: true, numero: Number(conOrden[1]), texto: conOrden[2] ?? "" };
  return null;
}

/** Parte las líneas en bloques. `dentroDePlegable`: un `<details>` dentro de otro es texto. */
function partirLineas(lineas: readonly string[], dentroDePlegable: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  let parrafo: string[] = [];
  const cerrarParrafo = () => {
    if (parrafo.length) bloques.push({ tipo: "parrafo", texto: parrafo.join("\n") });
    parrafo = [];
  };

  let i = 0;
  while (i < lineas.length) {
    const linea = lineas[i] ?? "";
    const limpia = linea.trim();

    if (limpia === "") {
      cerrarParrafo();
      i++;
      continue;
    }

    if (!dentroDePlegable && ABRE_PLEGABLE.test(limpia)) {
      cerrarParrafo();
      i++;
      let resumen = RESUMEN_POR_DEFECTO;
      const posibleResumen = RESUMEN.exec((lineas[i] ?? "").trim());
      if (posibleResumen) {
        resumen = posibleResumen[1]?.trim() || RESUMEN_POR_DEFECTO;
        i++;
      }
      const dentro: string[] = [];
      while (i < lineas.length && !CIERRA_PLEGABLE.test((lineas[i] ?? "").trim())) dentro.push(lineas[i++] ?? "");
      i++; // el cierre (o el final)
      bloques.push({ tipo: "plegable", resumen, bloques: partirLineas(dentro, true) });
      continue;
    }

    const titulo = TITULO.exec(limpia);
    if (titulo) {
      cerrarParrafo();
      bloques.push({ tipo: "titulo", nivel: (titulo[1]?.length ?? 1) as 1 | 2 | 3 | 4, texto: titulo[2] ?? "" });
      i++;
      continue;
    }

    const primero = elementoDeLista(limpia);
    // Como en Markdown, una lista numerada solo corta un párrafo si empieza en 1: «…nació en\n1985. Luego…» es texto.
    if (primero && (parrafo.length === 0 || !primero.ordenada || primero.numero === 1)) {
      cerrarParrafo();
      const elementos: string[] = [primero.texto];
      i++;
      while (i < lineas.length) {
        const siguiente = lineas[i] ?? "";
        if (SANGRADA.test(siguiente) && !elementoDeLista(siguiente.trim())) {
          elementos[elementos.length - 1] += `\n${siguiente.trim()}`;
          i++;
          continue;
        }
        // Líneas en blanco entre elementos (lista «holgada»): la lista sigue si lo siguiente es otro elemento suyo.
        let j = i;
        while (j < lineas.length && (lineas[j] ?? "").trim() === "") j++;
        const otro = elementoDeLista((lineas[j] ?? "").trim());
        if (!otro || otro.ordenada !== primero.ordenada) break;
        elementos.push(otro.texto);
        i = j + 1;
      }
      bloques.push({ tipo: "lista", ordenada: primero.ordenada, inicio: primero.numero, elementos });
      continue;
    }

    parrafo.push(linea.trimEnd());
    i++;
  }
  cerrarParrafo();
  return bloques;
}

/** Parte el texto de un mensaje en bloques. */
export function partirBloques(texto: string): Bloque[] {
  return partirLineas(texto.replace(/\r\n?/g, "\n").split("\n"), false);
}
