/**
 * Reevaluación periódica ([ADR 0015](../../../docs/decisiones/0015-reevaluacion-mensual.md)): cuándo toca, cómo se
 * pospone y cómo se comparan los niveles de antes y de ahora. Núcleo compartido (ADR 0002): lo usan la API (para
 * `Perfil.reevaluacionPendiente` y la comparación que guarda) y la web y la app (textos).
 */
import { compararNiveles, nivelGlobal } from "./mcer";
import { type CambioDestreza, type CambioNivel, DESTREZAS, type ComparacionEvaluacion, type Destreza, type NivelMcer, type Niveles } from "./tipos";

/** `REEVALUACION_DIAS` por defecto: una vez al mes. */
export const DIAS_REEVALUACION_POR_DEFECTO = 30;
/** «Recordármelo en una semana». */
export const DIAS_POSPONER_REEVALUACION = 7;

const DIA_MS = 86_400_000;

export interface DatosReevaluacion {
  /** Fin de la última evaluación terminada; `null` si aún no hay ninguna (entonces toca la inicial, no esta). */
  fechaUltimaEvaluacion: Date | null;
  /** Hasta cuándo la pospuso el alumno; `null` si no la ha pospuesto. */
  pospuestaHasta: Date | null;
  /** Días entre una evaluación y la siguiente (`REEVALUACION_DIAS`). */
  dias: number;
}

/**
 * Desde cuándo toca la próxima reevaluación: `dias` después de la última evaluación o, si se pospuso más allá, cuando
 * acaba el aplazamiento. `null` sin ninguna evaluación.
 */
export function proximaReevaluacion({ fechaUltimaEvaluacion, pospuestaHasta, dias }: DatosReevaluacion): Date | null {
  if (!fechaUltimaEvaluacion) return null;
  const segun = fechaUltimaEvaluacion.getTime() + dias * DIA_MS;
  return new Date(Math.max(segun, pospuestaHasta?.getTime() ?? -Infinity));
}

/** Si toca reevaluarse ya (`ahora` ha llegado a `proximaReevaluacion`). */
export function reevaluacionPendiente(datos: DatosReevaluacion, ahora: Date): boolean {
  const proxima = proximaReevaluacion(datos);
  return proxima !== null && ahora.getTime() >= proxima.getTime();
}

/** Hasta cuándo queda pospuesta al pulsar «Recordármelo en una semana». */
export function posponerHasta(ahora: Date, dias = DIAS_POSPONER_REEVALUACION): Date {
  return new Date(ahora.getTime() + dias * DIA_MS);
}

/** Sube, igual o baja; `no_evaluada` si tenía nivel y esta vez no se midió; `sin_datos` si no lo tenía. */
export function cambioNivel(antes: NivelMcer | null, ahora: NivelMcer | null): CambioNivel {
  if (antes === null) return "sin_datos";
  if (ahora === null) return "no_evaluada";
  const diferencia = compararNiveles(ahora, antes);
  return diferencia > 0 ? "sube" : diferencia < 0 ? "baja" : "igual";
}

const cambio = (antes: NivelMcer | null, ahora: NivelMcer | null): CambioDestreza => ({ antes, ahora, cambio: cambioNivel(antes, ahora) });

/** La comparación por destreza (en el orden de `DESTREZAS`) y la del nivel global, sin el comentario. */
export function compararEvaluaciones(anteriores: Niveles, actuales: Niveles): Omit<ComparacionEvaluacion, "comentario"> {
  return {
    anteriores,
    destrezas: DESTREZAS.map((destreza) => ({ destreza, ...cambio(anteriores[destreza], actuales[destreza]) })),
    global: cambio(nivelGlobal(anteriores), nivelGlobal(actuales)),
  };
}

/** Para la interfaz: qué ha pasado con el nivel, en palabras (sirve también de texto para lectores de pantalla). */
export const NOMBRES_CAMBIO: Readonly<Record<CambioNivel, string>> = {
  sube: "sube",
  igual: "se mantiene",
  baja: "baja",
  no_evaluada: "no evaluada esta vez",
  sin_datos: "sin comparar",
};

/**
 * Destrezas que solo se miden con voz (ADR 0013). Si una evaluación no las mide (`null`), el perfil conserva el
 * último nivel que tuvieron: no hablar en una prueba no es perder el nivel oral (ADR 0015).
 */
export const DESTREZAS_ORALES: readonly Destreza[] = ["comprension_oral", "expresion_oral"];

/**
 * Los niveles del perfil según su historial de evaluaciones (de la más reciente a la más antigua): los de la última y,
 * en las orales que esa no midió, el último nivel que tuvieron. Sin evaluaciones, todo `null`. Es lo que se aplica al
 * terminar una evaluación y al borrar una (vuelve a calcularse con las que quedan).
 */
export function nivelesDelHistorial(evaluaciones: readonly Niveles[]): Niveles {
  const [ultima] = evaluaciones;
  const niveles = Object.fromEntries(DESTREZAS.map((d) => [d, ultima?.[d] ?? null])) as Niveles;
  for (const d of DESTREZAS_ORALES) {
    if (niveles[d] === null) niveles[d] = evaluaciones.find((e) => e[d] !== null)?.[d] ?? null;
  }
  return niveles;
}

/** «Ha pasado un mes», «Han pasado 3 semanas», «Han pasado 2 meses»… desde la última evaluación. */
export function tiempoDesdeEvaluacion(fechaUltimaEvaluacion: Date, ahora: Date): string {
  const dias = Math.max(0, Math.floor((ahora.getTime() - fechaUltimaEvaluacion.getTime()) / DIA_MS));
  if (dias < 7) return dias === 1 ? "Ha pasado un día" : `Han pasado ${dias} días`;
  if (dias < 28) {
    const semanas = Math.floor(dias / 7);
    return semanas === 1 ? "Ha pasado una semana" : `Han pasado ${semanas} semanas`;
  }
  const meses = Math.max(1, Math.round(dias / 30));
  return meses === 1 ? "Ha pasado un mes" : `Han pasado ${meses} meses`;
}

/** El título del aviso: «Ha pasado un mes: ¿vemos cuánto has avanzado?». */
export function tituloAvisoReevaluacion(fechaUltimaEvaluacion: Date, ahora: Date): string {
  return `${tiempoDesdeEvaluacion(fechaUltimaEvaluacion, ahora)}: ¿vemos cuánto has avanzado?`;
}
