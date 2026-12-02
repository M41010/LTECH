/**
 * Currículo: qué unidad toca trabajar ahora y qué sesión toca hoy (ADR 0012). Las unidades de cada idioma vienen
 * de `api/datos/idiomas/<codigo>.json` (ADR 0007); aquí solo se decide el orden. Núcleo compartido (ADR 0002).
 */
import { compararNiveles } from "./mcer";
import type { EstadoUnidad, Modo, NivelMcer, TipoSesion } from "./tipos";

export interface Unidad {
  /** Identificador estable dentro del idioma (p. ej. `a1-presentarse`). */
  clave: string;
  nivel: NivelMcer;
  /** Posición dentro de su nivel. */
  orden: number;
  titulo: string;
}

export interface ProgresoCurriculo {
  /** Claves de las unidades ya completadas. */
  completadas: Iterable<string>;
  /**
   * Nivel actual del perfil (su nivel global). Las unidades de niveles inferiores se dan por sabidas: a
   * quien ya tiene un B2 no se le proponen las de A1. `null` o sin indicar: se empieza desde abajo.
   */
  nivel?: NivelMcer | null;
}

/** Copia ordenada por nivel, luego por `orden` y, para desempatar de forma estable, por `clave`. */
export function ordenarUnidades<T extends Unidad>(unidades: readonly T[]): T[] {
  return [...unidades].sort(
    (a, b) => compararNiveles(a.nivel, b.nivel) || a.orden - b.orden || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0),
  );
}

/** Unidades que quedan por hacer, en el orden en que tocan. */
export function unidadesPendientes<T extends Unidad>(unidades: readonly T[], progreso: ProgresoCurriculo): T[] {
  const completadas = new Set(progreso.completadas);
  const desde = progreso.nivel ?? null;
  return ordenarUnidades(unidades).filter(
    (u) => !completadas.has(u.clave) && (desde === null || compararNiveles(u.nivel, desde) >= 0),
  );
}

/** La siguiente unidad que toca, o `null` si no queda ninguna. */
export function siguienteUnidad<T extends Unidad>(unidades: readonly T[], progreso: ProgresoCurriculo): T | null {
  return unidadesPendientes(unidades, progreso)[0] ?? null;
}

/**
 * La unidad que pasa a estar en curso cuando se completa una: la siguiente desde el nivel del perfil y, si en su
 * nivel o por encima ya no queda ninguna (los currículos de italiano, francés y alemán llegan hasta B1 y la
 * evaluación puede dar B2, por ejemplo), la primera que quede sin hacer de cualquier nivel. Así no se queda sin
 * unidad mientras quede alguna pendiente.
 */
export function unidadTrasCompletar<T extends Unidad>(unidades: readonly T[], progreso: ProgresoCurriculo): T | null {
  return siguienteUnidad(unidades, progreso) ?? siguienteUnidad(unidades, { completadas: progreso.completadas });
}

/** Lo que hace falta del perfil para decidir qué sesión toca hoy. */
export interface DatosRecomendacion {
  modo: Modo;
  evaluacionPendiente: boolean;
  /** Toca la reevaluación periódica (`reevaluacion.ts`, ADR 0015). Sin indicar, no. */
  reevaluacionPendiente?: boolean;
  /** Estado de la unidad actual; `null` si el perfil no tiene unidad. */
  estadoUnidadActual: EstadoUnidad | null;
}

/**
 * «La sesión de hoy»: la evaluación mientras no se haya terminado ninguna o cuando toca la reevaluación periódica
 * (antes que la lección: ADR 0015; se puede posponer una semana); después, en `desde_cero`, la lección de la unidad
 * actual mientras no esté completada (manda el currículo); en el resto (perfeccionamiento, o con el currículo
 * terminado), una conversación. El otro tipo siempre se puede elegir a mano.
 */
export function recomendarSesion({ modo, evaluacionPendiente, reevaluacionPendiente = false, estadoUnidadActual }: DatosRecomendacion): TipoSesion {
  if (evaluacionPendiente || reevaluacionPendiente) return "evaluacion";
  if (modo === "desde_cero" && estadoUnidadActual !== null && estadoUnidadActual !== "completada") return "leccion";
  return "conversacion";
}
