/**
 * Currículo: qué unidad toca trabajar ahora. Las unidades de cada idioma vienen de
 * `api/datos/idiomas/<codigo>.json` (ADR 0007); aquí solo se decide el orden. Núcleo compartido (ADR 0002).
 */
import { compararNiveles } from "./mcer";
import type { NivelMcer } from "./tipos";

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
