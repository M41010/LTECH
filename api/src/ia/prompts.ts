/**
 * Cargador de los prompts versionados (`prompts/<uso>/vN.md`, ver `prompts/LEEME.md` y ADR 0001).
 *
 * Cada archivo empieza con una cabecera YAML sencilla (`clave: valor` y listas `[a, b]`) con `uso`, `version`
 * y `variables`; el resto es el texto, con variables `{{nombre}}`. Se valida con rigor: una variable usada en
 * el texto y no declarada (o al revés), o una que falte o sobre al rellenarlo, es un error. Así una errata en
 * un nombre no llega al modelo como `{{nivle}}` literal.
 *
 * Los `.md` se leen en tiempo de ejecución y se guardan en memoria. Con tsx están junto a este archivo
 * (`src/ia/prompts/`); en producción el código va empaquetado en `dist/server.js` y la imagen copia los prompts
 * a `src/ia/prompts/` (ver `api/Dockerfile`), así que se busca en los dos sitios.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Versiones activas. Un cambio de comportamiento es un archivo nuevo y se cambia aquí. */
export const PROMPTS = {
  tutor: "tutor/v2",
  /** Desde `v2`: en una reevaluación, parte de los niveles anteriores y busca si ya llega al siguiente (ADR 0015). */
  evaluacion: "evaluacion/v2",
  /**
   * Desde `v2`: estima la expresión oral si hubo intervenciones por voz (ADR 0013). Desde `v3`: en una reevaluación,
   * además el comentario de qué ha cambiado (`comentarioCambios`, ADR 0015).
   */
  evaluacionResultado: "evaluacion/v3.resultado",
  /** Desde `v3`: notas prudentes de pronunciación con las palabras dudosas de la voz (ADR 0013). */
  analisis: "analisis/v3",
  /** Genera la lección del día (primer mensaje del tutor en una sesión `leccion`). */
  leccion: "leccion/v2",
  /** *System prompt* de la práctica guiada que sigue a la lección. */
  leccionPractica: "leccion-practica/v1",
  analisisLeccion: "analisis-leccion/v2",
} as const;

export type Prompt = {
  uso: string;
  /** Lo que se guarda en `sesiones.version_prompt` y `analisis_sesion.version_prompt`. */
  version: string;
  variables: readonly string[];
  cuerpo: string;
};

const CANDIDATOS = [
  // tsx: src/ia/prompts.ts → src/ia/prompts/
  new URL("./prompts/", import.meta.url),
  // Empaquetado: dist/server.js → src/ia/prompts/
  new URL("../src/ia/prompts/", import.meta.url),
];

/** Directorio de los prompts: el primero de los candidatos que exista. */
export function directorioPrompts(candidatos: readonly URL[] = CANDIDATOS): URL {
  const encontrado = candidatos.find((url) => existsSync(fileURLToPath(url)));
  if (!encontrado) {
    throw new Error(
      `No se encuentran los prompts. Se han buscado en: ${candidatos.map((u) => fileURLToPath(u)).join(", ")}. ` +
        "En la imagen de producción tienen que estar copiados en src/ia/prompts/ (ver api/Dockerfile).",
    );
  }
  return encontrado;
}

const VARIABLE = /\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g;
const NOMBRE_VARIABLE = /^[a-z_][a-z0-9_]*$/;

/** Interpreta un prompt (cabecera + cuerpo). `nombre` solo sirve para los mensajes de error. */
export function interpretarPrompt(contenido: string, nombre: string): Prompt {
  const texto = contenido.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const partes = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(texto);
  if (!partes) throw new Error(`${nombre}: falta la cabecera YAML entre dos líneas «---»`);
  const [, cabeceraTexto = "", cuerpo = ""] = partes;

  const cabecera = new Map<string, string | string[]>();
  for (const [i, linea] of cabeceraTexto.split("\n").entries()) {
    if (linea.trim() === "" || linea.trimStart().startsWith("#")) continue;
    const campo = /^([a-z_]+):\s*(.*)$/.exec(linea);
    if (!campo) throw new Error(`${nombre}: línea ${i + 2} de la cabecera no es «clave: valor»`);
    const [, clave = "", valor = ""] = campo;
    if (cabecera.has(clave)) throw new Error(`${nombre}: la clave «${clave}» está repetida en la cabecera`);
    const lista = /^\[(.*)\]$/.exec(valor.trim());
    cabecera.set(
      clave,
      lista ? (lista[1] ?? "").split(",").map((v) => v.trim()).filter(Boolean) : valor.trim().replace(/^["']|["']$/g, ""),
    );
  }

  const textoDe = (clave: string): string => {
    const valor = cabecera.get(clave);
    if (typeof valor !== "string" || valor === "") throw new Error(`${nombre}: falta «${clave}» en la cabecera`);
    return valor;
  };
  const uso = textoDe("uso");
  const version = textoDe("version");
  const variables = cabecera.get("variables");
  if (!Array.isArray(variables)) throw new Error(`${nombre}: «variables» debe ser una lista, p. ej. [idioma, nivel]`);
  const declaradas = new Set<string>();
  for (const v of variables) {
    if (!NOMBRE_VARIABLE.test(v)) throw new Error(`${nombre}: «${v}» no es un nombre de variable válido`);
    if (declaradas.has(v)) throw new Error(`${nombre}: la variable «${v}» está declarada dos veces`);
    declaradas.add(v);
  }

  const usadas = new Set([...cuerpo.matchAll(VARIABLE)].map((m) => m[1] ?? ""));
  const sinDeclarar = [...usadas].filter((v) => !declaradas.has(v));
  if (sinDeclarar.length) throw new Error(`${nombre}: usa variables sin declarar: ${sinDeclarar.join(", ")}`);
  const sinUsar = [...declaradas].filter((v) => !usadas.has(v));
  if (sinUsar.length) throw new Error(`${nombre}: declara variables que no usa: ${sinUsar.join(", ")}`);
  // Llaves dobles que no son una variable bien escrita (p. ej. «{{ Nivel }}»): casi seguro, una errata.
  const restos = cuerpo.replace(VARIABLE, "");
  if (restos.includes("{{") || restos.includes("}}")) {
    throw new Error(`${nombre}: hay llaves dobles que no forman una variable válida ({{minúsculas_y_guiones_bajos}})`);
  }

  return { uso, version, variables: [...declaradas], cuerpo: cuerpo.trim() };
}

const cache = new Map<string, Prompt>();

/** Carga `prompts/<ruta>.md` (p. ej. `tutor/v1`), con caché en memoria. */
export function cargarPrompt(ruta: string, directorio?: URL): Prompt {
  if (!/^[a-z-]+\/v\d+(\.[a-z-]+)?$/.test(ruta)) throw new Error(`Ruta de prompt no válida: «${ruta}»`);
  const archivo = new URL(`${ruta}.md`, directorio ?? directorioPrompts());
  const clave = archivo.href;
  const enCache = cache.get(clave);
  if (enCache) return enCache;
  const prompt = interpretarPrompt(readFileSync(archivo, "utf8"), `${ruta}.md`);
  if (prompt.version !== ruta) {
    throw new Error(`${ruta}.md: la cabecera dice version «${prompt.version}», pero el archivo es «${ruta}»`);
  }
  cache.set(clave, prompt);
  return prompt;
}

/** Carga todos los prompts activos. `server.ts` lo llama al arrancar: si falta uno, mejor no arrancar. */
export function cargarPromptsActivos(directorio?: URL): Prompt[] {
  return Object.values(PROMPTS).map((ruta) => cargarPrompt(ruta, directorio));
}

/**
 * Rellena las variables del prompt. Lanza un error si falta alguna declarada o sobra alguna no declarada.
 * Los valores se insertan tal cual: un `{{x}}` dentro de un valor no se vuelve a sustituir.
 */
export function rellenarPrompt(prompt: Prompt, valores: Readonly<Record<string, string>>): string {
  const declaradas = new Set(prompt.variables);
  const faltan = prompt.variables.filter((v) => !Object.hasOwn(valores, v));
  const sobran = Object.keys(valores).filter((v) => !declaradas.has(v));
  if (faltan.length || sobran.length) {
    const detalles = [
      faltan.length ? `faltan ${faltan.join(", ")}` : "",
      sobran.length ? `sobran ${sobran.join(", ")}` : "",
    ].filter(Boolean);
    throw new Error(`Prompt ${prompt.version}: ${detalles.join("; ")}`);
  }
  return prompt.cuerpo.replace(VARIABLE, (_, nombre: string) => valores[nombre] ?? "");
}
