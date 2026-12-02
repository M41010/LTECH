/**
 * Niveles del MCER (Marco Común Europeo de Referencia): orden, comparación, nivel global del perfil y
 * cuánto explica el tutor en español según el nivel. Núcleo compartido (ADR 0002): sin dependencias.
 */
import { DESTREZAS, NIVELES_MCER, type Destreza, type NivelMcer, type Niveles } from "./tipos";

/** Posición del nivel: A1 = 0 … C2 = 5. */
export function indiceNivel(nivel: NivelMcer): number {
  return NIVELES_MCER.indexOf(nivel);
}

/** Comprueba que un valor cualquiera (p. ej. de un JSON) es un nivel MCER válido. */
export function esNivelMcer(valor: unknown): valor is NivelMcer {
  return typeof valor === "string" && (NIVELES_MCER as readonly string[]).includes(valor);
}

/** Para `Array.prototype.sort`: negativo si `a` es menor que `b`, 0 si son iguales, positivo si es mayor. */
export function compararNiveles(a: NivelMcer, b: NivelMcer): number {
  return indiceNivel(a) - indiceNivel(b);
}

/** El nivel siguiente, o `null` si ya es C2. */
export function siguienteNivel(nivel: NivelMcer): NivelMcer | null {
  return NIVELES_MCER[indiceNivel(nivel) + 1] ?? null;
}

/**
 * Nivel global del perfil a partir de los niveles por destreza.
 *
 * Criterio: la **mediana de las destrezas evaluadas, redondeada hacia abajo**. Con un número par de
 * destrezas se toma el menor de los dos niveles centrales. Las destrezas sin evaluar (`null`, como las
 * orales hasta la fase 2) no cuentan. Si no hay ninguna evaluada, `null`.
 *
 * Por qué la mediana: una destreza muy por encima o por debajo del resto (p. ej. lectura C1 con
 * expresión escrita A2) no arrastra el nivel global, cosa que sí haría la media. Por qué hacia abajo: es
 * más útil que el tutor se quede un poco por debajo de lo que el alumno puede (y suba al ver que va
 * sobrado) que hablarle por encima de su nivel.
 */
export function nivelGlobal(niveles: Partial<Niveles>): NivelMcer | null {
  const evaluados = DESTREZAS.map((d) => niveles[d])
    .filter((n): n is NivelMcer => esNivelMcer(n))
    .sort(compararNiveles);
  if (evaluados.length === 0) return null;
  return evaluados[Math.floor((evaluados.length - 1) / 2)];
}

/** Nombre de cada destreza en español, para la interfaz. */
export const NOMBRES_DESTREZA: Readonly<Record<Destreza, string>> = {
  comprension_oral: "Comprensión oral",
  expresion_oral: "Expresión oral",
  lectura: "Comprensión lectora",
  escritura: "Expresión escrita",
  gramatica: "Gramática",
  vocabulario: "Vocabulario",
};

/** Nombre y descripción corta de cada nivel, en español (según las descripciones generales del MCER). */
export const DESCRIPCIONES_NIVEL: Readonly<Record<NivelMcer, { nombre: string; descripcion: string }>> = {
  A1: {
    nombre: "Acceso",
    descripcion: "Entiende y usa expresiones cotidianas muy básicas y frases sencillas sobre sí mismo.",
  },
  A2: {
    nombre: "Plataforma",
    descripcion: "Se comunica en tareas sencillas y habituales sobre temas conocidos.",
  },
  B1: {
    nombre: "Umbral",
    descripcion: "Se desenvuelve en la mayoría de situaciones de viaje y habla de experiencias y planes.",
  },
  B2: {
    nombre: "Avanzado",
    descripcion: "Conversa con fluidez y naturalidad con nativos y defiende un punto de vista.",
  },
  C1: {
    nombre: "Dominio operativo eficaz",
    descripcion: "Se expresa con fluidez y espontaneidad y usa el idioma con flexibilidad en el trabajo y los estudios.",
  },
  C2: {
    nombre: "Maestría",
    descripcion: "Lo entiende prácticamente todo y matiza con precisión incluso en situaciones complejas.",
  },
};

/** Proporción de la explicación que el tutor da en español, por nivel (0 = todo en el idioma; 1 = todo en español). */
export type ProporcionesEspanol = Readonly<Record<NivelMcer, number>>;

/** Valores por defecto: mucho apoyo al principio y nada a partir de C1. */
export const PROPORCION_ESPANOL_POR_DEFECTO: ProporcionesEspanol = {
  A1: 0.9,
  A2: 0.7,
  B1: 0.4,
  B2: 0.15,
  C1: 0,
  C2: 0,
};

/**
 * Cuánto de las explicaciones (correcciones, gramática) da el tutor en español según el nivel.
 *
 * `configIdioma` permite que un idioma ajuste algunos niveles (p. ej. desde su JSON de datos); lo que no
 * indique sale de `PROPORCION_ESPANOL_POR_DEFECTO`. Sin nivel (perfil aún sin evaluar) se trata como A1.
 * El resultado siempre está entre 0 y 1; un valor de configuración no numérico se ignora.
 */
export function proporcionExplicacionEnEspanol(
  nivel: NivelMcer | null,
  configIdioma?: Partial<Record<NivelMcer, number>>,
): number {
  const clave = nivel ?? "A1";
  const configurado = configIdioma?.[clave];
  const valor =
    typeof configurado === "number" && Number.isFinite(configurado)
      ? configurado
      : PROPORCION_ESPANOL_POR_DEFECTO[clave];
  return Math.min(1, Math.max(0, valor));
}
