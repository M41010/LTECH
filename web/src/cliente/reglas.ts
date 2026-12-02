/**
 * Decisiones de la interfaz que no dependen de React: qué hace «Sesión de hoy» y qué evaluación
 * corresponde a una sesión. Puras, para probarlas sin navegador.
 */
import type { Evaluacion, Perfil, Sesion } from "@/lib/tipos";

export type AccionSesionDeHoy =
  | { tipo: "continuar"; sesionId: string; etiqueta: string; descripcion: string }
  | { tipo: "abrir"; tipoSesion: "conversacion" | "evaluacion"; etiqueta: string; descripcion: string };

/**
 * «Sesión de hoy»: si hay una en curso, se continúa (la API devolvería esa misma al abrir otra); si el
 * perfil tiene la evaluación pendiente, se abre la evaluación; si no, una conversación.
 */
export function accionSesionDeHoy(
  perfil: Pick<Perfil, "evaluacionPendiente">,
  sesionEnCurso: Pick<Sesion, "id" | "tipo"> | null,
): AccionSesionDeHoy {
  if (sesionEnCurso) {
    const esEvaluacion = sesionEnCurso.tipo === "evaluacion";
    return {
      tipo: "continuar",
      sesionId: sesionEnCurso.id,
      etiqueta: esEvaluacion ? "Continuar la evaluación" : "Continuar la sesión",
      descripcion: esEvaluacion
        ? "Tienes la evaluación a medias: sigue donde la dejaste."
        : "Tienes una sesión a medias: sigue donde la dejaste.",
    };
  }
  if (perfil.evaluacionPendiente) {
    return {
      tipo: "abrir",
      tipoSesion: "evaluacion",
      etiqueta: "Hacer la evaluación",
      descripcion: "Una conversación con el tutor para conocer tu nivel antes de empezar.",
    };
  }
  return {
    tipo: "abrir",
    tipoSesion: "conversacion",
    etiqueta: "Sesión de hoy",
    descripcion: "Conversación con el tutor, adaptada a tu nivel y a tus errores.",
  };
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
