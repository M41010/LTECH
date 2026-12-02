/**
 * Decisiones de la interfaz que no dependen de React: qué hace «Sesión de hoy» y qué evaluación
 * corresponde a una sesión. Puras, para probarlas sin navegador.
 */
import { recomendarSesion } from "@/lib/curriculo";
import type { Evaluacion, Perfil, Sesion, TipoSesion, UnidadResumen } from "@/lib/tipos";

export type AccionAbrir = { tipo: "abrir"; tipoSesion: TipoSesion; etiqueta: string; descripcion: string };

export type AccionSesionDeHoy = { tipo: "continuar"; sesionId: string; etiqueta: string; descripcion: string } | AccionAbrir;

type PerfilSesionDeHoy = Pick<Perfil, "evaluacionPendiente" | "sesionRecomendada" | "unidadActual"> &
  Partial<Pick<Perfil, "reevaluacionPendiente" | "modo">>;

/** La reevaluación periódica (ADR 0015): toca y es lo que recomienda la API. */
export const tocaReevaluacion = (perfil: PerfilSesionDeHoy): boolean =>
  Boolean(perfil.reevaluacionPendiente) && !perfil.evaluacionPendiente && perfil.sesionRecomendada.tipo === "evaluacion";

/** Abrir la reevaluación (también antes de tiempo, desde el perfil). */
export const ACCION_REEVALUACION: AccionAbrir = {
  tipo: "abrir",
  tipoSesion: "evaluacion",
  etiqueta: "Empezar la reevaluación",
  descripcion: "Una conversación corta con el tutor para ver cuánto has avanzado desde la última evaluación.",
};

const CONTINUAR: Record<TipoSesion, { etiqueta: string; descripcion: string }> = {
  evaluacion: { etiqueta: "Continuar la evaluación", descripcion: "Tienes la evaluación a medias: sigue donde la dejaste." },
  leccion: { etiqueta: "Continuar la lección", descripcion: "Tienes la lección a medias: sigue donde la dejaste." },
  conversacion: { etiqueta: "Continuar la sesión", descripcion: "Tienes una sesión a medias: sigue donde la dejaste." },
};

/** Abrir una sesión de un tipo, con el texto que dice qué toca. */
export function accionAbrir(tipoSesion: TipoSesion, unidad: Pick<UnidadResumen, "titulo"> | null): AccionAbrir {
  switch (tipoSesion) {
    case "evaluacion":
      return {
        tipo: "abrir",
        tipoSesion,
        etiqueta: "Hacer la evaluación",
        descripcion: "Una conversación con el tutor para conocer tu nivel antes de empezar.",
      };
    case "leccion":
      return {
        tipo: "abrir",
        tipoSesion,
        etiqueta: unidad ? `Lección: ${unidad.titulo}` : "Lección",
        descripcion: "La unidad que toca del currículo: explicación, ejercicios y práctica guiada con el tutor.",
      };
    case "conversacion":
      return {
        tipo: "abrir",
        tipoSesion,
        etiqueta: "Conversación",
        descripcion: unidad
          ? `Conversación libre con el tutor, con el tema de «${unidad.titulo}» y adaptada a tus errores.`
          : "Conversación con el tutor, adaptada a tu nivel y a tus errores.",
      };
  }
}

/**
 * «Sesión de hoy»: si hay una en curso, se continúa (la API devolvería esa misma al abrir otra); si no, la que
 * recomienda la API (`sesionRecomendada`: la evaluación pendiente, la lección de la unidad actual o una
 * conversación).
 */
export function accionSesionDeHoy(perfil: PerfilSesionDeHoy, sesionEnCurso: Pick<Sesion, "id" | "tipo"> | null): AccionSesionDeHoy {
  if (sesionEnCurso) return { tipo: "continuar", sesionId: sesionEnCurso.id, ...CONTINUAR[sesionEnCurso.tipo] };
  if (tocaReevaluacion(perfil)) return ACCION_REEVALUACION;
  const { tipo, unidad } = perfil.sesionRecomendada;
  return accionAbrir(tipo, tipo === "leccion" ? unidad : perfil.unidadActual);
}

/**
 * La otra opción a mano: con la lección recomendada, una conversación; con la conversación, una lección de la unidad
 * actual (si el idioma tiene currículo); con la reevaluación, la sesión de siempre (no es obligatoria). Nada si hay
 * una sesión en curso o falta la evaluación inicial.
 */
export function otraSesionDeHoy(perfil: PerfilSesionDeHoy, sesionEnCurso: Pick<Sesion, "id"> | null): AccionAbrir | null {
  if (sesionEnCurso || perfil.evaluacionPendiente) return null;
  if (tocaReevaluacion(perfil)) {
    const habitual = recomendarSesion({
      modo: perfil.modo ?? "perfeccionamiento",
      evaluacionPendiente: false,
      estadoUnidadActual: perfil.unidadActual?.estado ?? null,
    });
    return accionAbrir(habitual, perfil.unidadActual);
  }
  const { tipo } = perfil.sesionRecomendada;
  if (tipo === "leccion") return accionAbrir("conversacion", perfil.unidadActual);
  if (tipo === "conversacion" && perfil.unidadActual) return accionAbrir("leccion", perfil.unidadActual);
  return null;
}

/** Margen para casar una evaluación con su sesión: se crea al finalizar, unos segundos después. */
const MARGEN_EVALUACION_MS = 10 * 60_000;

/**
 * Qué evaluación salió de una sesión de evaluación. El contrato no las enlaza (`GET /api/sesiones/:id` no
 * trae la evaluación), así que se elige la creada entre el inicio de la sesión y poco después de su fin, la
 * más cercana al fin. `null` si no hay ninguna que encaje.
 */
export function evaluacionDeSesion(
  sesion: Pick<Sesion, "iniciadaEn" | "finalizadaEn">,
  evaluaciones: Evaluacion[],
): Evaluacion | null {
  const inicio = Date.parse(sesion.iniciadaEn);
  if (!Number.isFinite(inicio)) return null;
  const fin = sesion.finalizadaEn ? Date.parse(sesion.finalizadaEn) : Number.NaN;
  const referencia = Number.isFinite(fin) ? fin : inicio;
  const limite = referencia + MARGEN_EVALUACION_MS;
  let mejor: Evaluacion | null = null;
  let mejorDistancia = Infinity;
  for (const evaluacion of evaluaciones) {
    const creada = Date.parse(evaluacion.creadaEn);
    if (!Number.isFinite(creada) || creada < inicio || creada > limite) continue;
    const distancia = Math.abs(creada - referencia);
    if (distancia < mejorDistancia) {
      mejor = evaluacion;
      mejorDistancia = distancia;
    }
  }
  return mejor;
}
