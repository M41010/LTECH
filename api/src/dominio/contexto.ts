/**
 * Contexto de los prompts (lógica pura): convierte los datos del perfil en las variables de texto de
 * `tutor/vN`, `evaluacion/vN`, `evaluacion/vN.resultado`, `analisis/vN` y los de la lección (`leccion/vN`,
 * `leccion-practica/vN`, `analisis-leccion/vN`), y formatea la transcripción.
 *
 * Todo lo que va al *system prompt* de una sesión se calcula una vez al empezarla (la fecha incluida) y se
 * guarda: así no cambia entre turnos y la caché de prompts lo aprovecha.
 */
import { NOMBRES_DESTREZA, nivelGlobal, proporcionExplicacionEnEspanol } from "@nucleo/mcer";
import { DESTREZAS, type Modo, type NivelMcer, type Niveles, type OrigenMensaje, type PalabraDudosa, type TipoEvaluacion } from "@nucleo/tipos";
import type { MensajeIA } from "../ia/proveedor.js";
import { contarTurnosVoz, lineasPronunciacion } from "./voz.js";

/** Máximo de errores activos que se pasan al tutor y al análisis. */
export const MAX_ERRORES_CONTEXTO = 5;
/** Máximo de errores activos que se pasan al análisis, para que reutilice sus claves. */
export const MAX_ERRORES_ANALISIS = 30;
/** Máximo de tarjetas que se proponen repasar en una sesión. */
export const MAX_TARJETAS_CONTEXTO = 10;

/**
 * Primer mensaje (del usuario) que se manda a la IA, que exige empezar con uno. No se guarda ni se muestra:
 * le pide al tutor que abra la sesión.
 */
export const INICIO_SESION = "[Empieza la sesión: saluda y propón el primer tema o la primera tarea.]";

export type IdiomaContexto = {
  codigo: string;
  /** Nombre en español, como en `datos/idiomas` («Inglés»). */
  nombre: string;
  /** `config.explicacionesEnEspanol` del JSON del idioma. */
  explicacionesEnEspanol?: Partial<Record<NivelMcer, number>>;
};

export type ErrorContexto = { clavePatron: string; dicho: string; correccion: string; vecesVisto: number; ultimaVez: Date };
export type TarjetaContexto = { expresion: string; traduccion: string; vence: Date };
export type UnidadContexto = {
  titulo: string;
  nivel: NivelMcer;
  objetivos: string[];
  contenido?: Partial<Record<"vocabulario" | "gramatica" | "funciones" | "situaciones" | "expresiones", string[]>>;
};
export type MensajeTranscripcion = {
  rol: "usuario" | "tutor";
  contenido: string;
  /** Si el alumno lo dictó por voz (ADR 0013). Sin él, escrito. */
  origen?: OrigenMensaje;
  palabrasDudosas?: readonly PalabraDudosa[];
};

// ---------------------------------------------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------------------------------------------

export const nombreIdioma = (idioma: Pick<IdiomaContexto, "nombre">): string => idioma.nombre.toLocaleLowerCase("es");

export const modoLegible = (modo: Modo): string => (modo === "desde_cero" ? "desde cero" : "perfeccionamiento");

/** «Comprensión lectora: B2; Expresión escrita: B1; …; Comprensión oral: sin evaluar». */
export function nivelesLegibles(niveles: Niveles): string {
  return DESTREZAS.map((d) => `${NOMBRES_DESTREZA[d]}: ${niveles[d] ?? "sin evaluar"}`).join("; ");
}

export const nivelGlobalLegible = (niveles: Niveles): string => nivelGlobal(niveles) ?? "sin evaluar";

/** Proporción de las explicaciones en español, según el nivel global y la configuración del idioma. */
export function proporcionEspanol(niveles: Niveles, idioma: IdiomaContexto): string {
  const proporcion = proporcionExplicacionEnEspanol(nivelGlobal(niveles), idioma.explicacionesEnEspanol);
  return String(Math.round(proporcion * 100) / 100);
}

/** Los más vistos primero; a igualdad, el más reciente. */
export function erroresFrecuentes<T extends Pick<ErrorContexto, "vecesVisto" | "ultimaVez">>(errores: readonly T[], max = MAX_ERRORES_CONTEXTO): T[] {
  return [...errores].sort((a, b) => b.vecesVisto - a.vecesVisto || b.ultimaVez.getTime() - a.ultimaVez.getTime()).slice(0, max);
}

/** Inicio del día siguiente a `ahora`, en UTC: «vence hoy» es vencer antes de ese instante. */
export function finDelDia(ahora: Date): Date {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + 1));
}

/** Tarjetas que vencen hoy (o ya vencidas), las más atrasadas primero. */
export function tarjetasDeHoy<T extends Pick<TarjetaContexto, "vence">>(tarjetas: readonly T[], ahora: Date, max = MAX_TARJETAS_CONTEXTO): T[] {
  const limite = finDelDia(ahora).getTime();
  return tarjetas.filter((t) => t.vence.getTime() < limite).sort((a, b) => a.vence.getTime() - b.vence.getTime()).slice(0, max);
}

/** Bloques de datos de los prompts (tutor/v2, analisis/v2 y la transcripción). */
const ETIQUETAS_DE_DATOS = ["transcripcion", "errores_del_alumno", "vocabulario_de_repaso", "pronunciacion_dudosa"] as const;
const ETIQUETA_DE_DATOS = new RegExp(`<(\\/?\\s*(?:${ETIQUETAS_DE_DATOS.join("|")})\\s*)>`, "gi");

/**
 * Desactiva las etiquetas de los bloques de datos dentro de un texto que viene del alumno o del modelo: así no
 * puede cerrar el bloque en el que va y colar instrucciones fuera (`<transcripcion>` → `‹transcripcion›`).
 */
export const desactivarEtiquetas = (texto: string): string => texto.replace(ETIQUETA_DE_DATOS, "‹$1›");

/** Una línea por error: «- clave: «dicho» → «corrección»». El texto va con las etiquetas de datos desactivadas. */
export function formatearErrores(errores: readonly Pick<ErrorContexto, "clavePatron" | "dicho" | "correccion">[]): string {
  if (errores.length === 0) return "(ninguno registrado todavía)";
  return errores.map((e) => desactivarEtiquetas(`- ${e.clavePatron}: «${e.dicho}» → «${e.correccion}»`)).join("\n");
}

export function formatearVocabulario(tarjetas: readonly Pick<TarjetaContexto, "expresion" | "traduccion">[]): string {
  if (tarjetas.length === 0) return "(nada pendiente hoy)";
  return tarjetas.map((t) => desactivarEtiquetas(`- ${t.expresion} (${t.traduccion})`)).join("\n");
}

const APARTADOS_UNIDAD = [
  ["vocabulario", "Vocabulario"],
  ["gramatica", "Gramática"],
  ["funciones", "Funciones"],
  ["situaciones", "Situaciones"],
  ["expresiones", "Expresiones"],
] as const;

export function formatearUnidad(unidad: UnidadContexto | null): string {
  if (!unidad) return "(sin unidad asignada: conversación libre sobre lo que le interese)";
  const lineas = [`${unidad.titulo} (${unidad.nivel})`, "Objetivos:", ...unidad.objetivos.map((o) => `- ${o}`)];
  for (const [clave, titulo] of APARTADOS_UNIDAD) {
    const valores = unidad.contenido?.[clave];
    if (valores?.length) lineas.push(`${titulo}: ${valores.join(", ")}`);
  }
  return lineas.join("\n");
}

export function formatearCategorias(categorias: readonly { clave: string; nombre: string }[]): string {
  return categorias.map((c) => `- ${c.clave}: ${c.nombre}`).join("\n");
}

/** «miércoles, 2 de diciembre de 2026». Sin zona, la del proceso (`TZ`). */
export function fechaLegible(ahora: Date, zonaHoraria?: string): string {
  return new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: zonaHoraria }).format(ahora);
}

/**
 * Transcripción para el análisis o la evaluación: un turno por párrafo, con quién habla. Los prompts la meten
 * entre `<transcripcion>` y `</transcripcion>`: si el texto del alumno trae esas etiquetas, se desactivan para
 * que no pueda cerrar el bloque y colar instrucciones.
 *
 * Con `marcarVoz` (prompts desde `analisis/v3`, ADR 0013), las intervenciones dictadas van como
 * «Alumno (por voz, n.º 2):», numeradas como en el bloque de pronunciación dudosa.
 */
export function formatearTranscripcion(mensajes: readonly MensajeTranscripcion[], { marcarVoz = false } = {}): string {
  let porVoz = 0;
  return mensajes
    .map((m) => {
      let quien = m.rol === "usuario" ? "Alumno" : "Tutor";
      if (marcarVoz && m.rol === "usuario" && m.origen === "voz") quien = `Alumno (por voz, n.º ${++porVoz})`;
      return `${quien}: ${desactivarEtiquetas(m.contenido)}`;
    })
    .join("\n\n");
}

/**
 * Lo que saben de la voz los prompts de análisis y evaluación (desde `analisis/v3`, `analisis-leccion/v2` y
 * `evaluacion/v2.resultado`): cuántas intervenciones fueron por voz y qué palabras entendió el reconocimiento con poca
 * confianza, para el bloque `<pronunciacion_dudosa>`. Las palabras son del alumno: van con las etiquetas desactivadas.
 */
export function variablesVoz(mensajes: readonly MensajeTranscripcion[]): { turnos_voz: string; pronunciacion_dudosa: string } {
  const { alumno, voz } = contarTurnosVoz(mensajes);
  const lineas = lineasPronunciacion(mensajes);
  return {
    turnos_voz: voz === 0 ? "ninguna: todo fue por escrito" : `${voz} de ${alumno} intervenciones del alumno fueron por voz`,
    pronunciacion_dudosa: lineas.length ? desactivarEtiquetas(lineas.join("\n")) : "(ninguna)",
  };
}

/** Nota que sustituye a los mensajes que no se mandan a la IA en una sesión larga. */
export const MENSAJES_OMITIDOS = "[Se omiten aquí mensajes anteriores de esta sesión para no alargar el contexto.]";

/**
 * Lo que se manda de una sesión larga: el saludo del tutor (que abre el tema) y los últimos `max` mensajes,
 * empezando por uno del alumno para que los turnos sigan alternándose. Si se quita algo, el primero de los que
 * quedan lleva delante `MENSAJES_OMITIDOS`. Sin `max`, todo.
 */
export function recortarHistorial(historial: readonly MensajeTranscripcion[], max?: number): MensajeTranscripcion[] {
  if (max === undefined || historial.length <= max + 1) return [...historial];
  const [saludo, ...resto] = historial;
  let cola = resto.slice(-max);
  while (cola.length && cola[0]?.rol !== "usuario") cola = cola.slice(1);
  const [primero, ...siguientes] = cola;
  if (!saludo || !primero) return [...historial];
  const conSaludo = saludo.rol === "tutor" ? [saludo] : [];
  return [...conSaludo, { rol: primero.rol, contenido: `${MENSAJES_OMITIDOS}\n\n${primero.contenido}` }, ...siguientes];
}

/**
 * Historial tal como se manda a la IA: empieza con la marca `INICIO_SESION` (la API de mensajes exige que el
 * primero sea del usuario) y une los mensajes seguidos del mismo rol (p. ej. si el usuario reenvía tras un
 * fallo de la IA), porque los turnos deben alternarse. Con `max`, solo el saludo y los últimos `max` mensajes
 * (`recortarHistorial`): el coste de cada turno no crece sin límite con la sesión.
 */
export function mensajesParaIA(historial: readonly MensajeTranscripcion[], max?: number): MensajeIA[] {
  const resultado: MensajeIA[] = [{ rol: "usuario", contenido: INICIO_SESION }];
  for (const m of recortarHistorial(historial, max)) {
    const ultimo = resultado[resultado.length - 1];
    if (ultimo && ultimo.rol === m.rol) ultimo.contenido += `\n\n${m.contenido}`;
    else resultado.push({ rol: m.rol, contenido: m.contenido });
  }
  return resultado;
}

// ---------------------------------------------------------------------------------------------------------
// Variables de cada prompt
// ---------------------------------------------------------------------------------------------------------

export type DatosTutor = {
  nombre: string;
  idioma: IdiomaContexto;
  modo: Modo;
  niveles: Niveles;
  /** Errores activos del perfil (se eligen aquí los más frecuentes). */
  erroresActivos: readonly ErrorContexto[];
  /** Tarjetas del perfil candidatas (se eligen aquí las que vencen hoy). */
  tarjetas: readonly TarjetaContexto[];
  unidad: UnidadContexto | null;
  ahora: Date;
  zonaHoraria?: string;
};

/** Variables de `tutor/vN`. */
export function variablesTutor(d: DatosTutor): Record<string, string> {
  return {
    nombre: d.nombre,
    idioma: nombreIdioma(d.idioma),
    modo: modoLegible(d.modo),
    nivel_global: nivelGlobalLegible(d.niveles),
    niveles: nivelesLegibles(d.niveles),
    proporcion_espanol: proporcionEspanol(d.niveles, d.idioma),
    errores_activos: formatearErrores(erroresFrecuentes(d.erroresActivos)),
    vocabulario_repaso: formatearVocabulario(tarjetasDeHoy(d.tarjetas, d.ahora)),
    unidad: formatearUnidad(d.unidad),
    fecha: fechaLegible(d.ahora, d.zonaHoraria),
  };
}

export type DatosEvaluacion = {
  nombre: string;
  idioma: IdiomaContexto;
  modo: Modo;
  tipo: TipoEvaluacion;
  /** Niveles actuales del perfil: en una reevaluación, los de la evaluación anterior. */
  niveles: Niveles;
  ahora: Date;
  zonaHoraria?: string;
};

const nivelesAnteriores = (tipo: TipoEvaluacion, niveles: Niveles): string =>
  tipo === "inicial" ? "ninguna (es la primera evaluación)" : nivelesLegibles(niveles);

const tipoLegible = (tipo: TipoEvaluacion): string => (tipo === "inicial" ? "inicial" : "reevaluación");

/** Variables de `evaluacion/vN` (la conversación de la prueba). */
export function variablesEvaluacion(d: DatosEvaluacion): Record<string, string> {
  return {
    nombre: d.nombre,
    idioma: nombreIdioma(d.idioma),
    modo: modoLegible(d.modo),
    tipo_evaluacion: tipoLegible(d.tipo),
    niveles_anteriores: nivelesAnteriores(d.tipo, d.niveles),
    fecha: fechaLegible(d.ahora, d.zonaHoraria),
  };
}

/** Variables de `evaluacion/vN.resultado` (desde `v2`, con las de la voz). */
export function variablesResultadoEvaluacion(
  d: Omit<DatosEvaluacion, "nombre" | "ahora" | "zonaHoraria"> & { mensajes: readonly MensajeTranscripcion[] },
): Record<string, string> {
  return {
    idioma: nombreIdioma(d.idioma),
    modo: modoLegible(d.modo),
    tipo_evaluacion: tipoLegible(d.tipo),
    niveles_anteriores: nivelesAnteriores(d.tipo, d.niveles),
    transcripcion: formatearTranscripcion(d.mensajes, { marcarVoz: true }),
    ...variablesVoz(d.mensajes),
  };
}

export type DatosAnalisis = {
  idioma: IdiomaContexto;
  modo: Modo;
  niveles: Niveles;
  categorias: readonly { clave: string; nombre: string }[];
  erroresActivos: readonly ErrorContexto[];
  mensajes: readonly MensajeTranscripcion[];
};

/**
 * Variables de `leccion-practica/vN`: las mismas que las del tutor (el mismo contexto, otra forma de llevar la
 * sesión). Se nombra aparte para que un cambio en uno de los dos prompts no arrastre al otro sin querer.
 */
export const variablesPracticaLeccion = (d: DatosTutor): Record<string, string> => variablesTutor(d);

export type DatosLeccion = Omit<DatosTutor, "nombre" | "zonaHoraria">;

/** Variables de `leccion/vN` (la lección que se genera al abrir la sesión). */
export function variablesLeccion(d: DatosLeccion): Record<string, string> {
  return {
    idioma: nombreIdioma(d.idioma),
    modo: modoLegible(d.modo),
    nivel_global: nivelGlobalLegible(d.niveles),
    proporcion_espanol: proporcionEspanol(d.niveles, d.idioma),
    unidad: formatearUnidad(d.unidad),
    errores_activos: formatearErrores(erroresFrecuentes(d.erroresActivos)),
    vocabulario_repaso: formatearVocabulario(tarjetasDeHoy(d.tarjetas, d.ahora)),
  };
}

/** Variables de `analisis-leccion/vN`: las del análisis y la unidad que se trabajó. */
export function variablesAnalisisLeccion(d: DatosAnalisis & { unidad: UnidadContexto | null }): Record<string, string> {
  return { ...variablesAnalisis(d), unidad: formatearUnidad(d.unidad) };
}

/** Variables de `analisis/vN` (desde `v3`, con las de la voz). */
export function variablesAnalisis(d: DatosAnalisis): Record<string, string> {
  return {
    idioma: nombreIdioma(d.idioma),
    codigo_idioma: d.idioma.codigo,
    modo: modoLegible(d.modo),
    nivel_global: nivelGlobalLegible(d.niveles),
    categorias: formatearCategorias(d.categorias),
    // Más que al tutor: cuantas más claves conozca, más las reutiliza en lugar de inventar otras (ADR 0005).
    errores_activos: formatearErrores(erroresFrecuentes(d.erroresActivos, MAX_ERRORES_ANALISIS)),
    transcripcion: formatearTranscripcion(d.mensajes, { marcarVoz: true }),
    ...variablesVoz(d.mensajes),
  };
}
