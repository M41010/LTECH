/**
 * Textos y decisiones de la pantalla de inicio, sin React: «Sesión de hoy» (según `sesionRecomendada` de la API, o
 * continuar la que está en curso), la racha y los repasos pendientes.
 */
import { recomendarSesion } from "@nucleo/curriculo";
import { NOMBRES_DESTREZA } from "@nucleo/mcer";
import type { Racha } from "@nucleo/progreso";
import { NOMBRES_CAMBIO } from "@nucleo/reevaluacion";
import type { CambioDestreza, ComparacionEvaluacion, Idioma, Perfil, Sesion, TipoSesion, UnidadResumen } from "@nucleo/tipos";

export type AccionAbrir = { tipo: "abrir"; tipoSesion: TipoSesion; etiqueta: string; descripcion: string };
export type AccionSesionDeHoy = { tipo: "continuar"; sesionId: string; tipoSesion: TipoSesion; etiqueta: string; descripcion: string } | AccionAbrir;

const CONTINUAR: Record<TipoSesion, { etiqueta: string; descripcion: string }> = {
  evaluacion: { etiqueta: "Continuar la evaluación", descripcion: "Tienes la evaluación a medias: sigue donde la dejaste." },
  leccion: { etiqueta: "Continuar la lección", descripcion: "Tienes la lección a medias: sigue donde la dejaste." },
  conversacion: { etiqueta: "Continuar la sesión", descripcion: "Tienes una sesión a medias: sigue donde la dejaste." },
};

/** Abrir una sesión de un tipo, con el texto que dice qué toca. */
export function accionAbrir(tipoSesion: TipoSesion, unidad: Pick<UnidadResumen, "titulo"> | null): AccionAbrir {
  switch (tipoSesion) {
    case "evaluacion":
      return { tipo: "abrir", tipoSesion, etiqueta: "Hacer la evaluación", descripcion: "Una conversación con el tutor para conocer tu nivel antes de empezar." };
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

type PerfilSesionDeHoy = Pick<Perfil, "evaluacionPendiente" | "sesionRecomendada" | "unidadActual"> &
  Partial<Pick<Perfil, "reevaluacionPendiente" | "modo">>;

/** Toca la reevaluación periódica (ADR 0015) y es lo que recomienda la API. */
export const tocaReevaluacion = (perfil: PerfilSesionDeHoy): boolean =>
  Boolean(perfil.reevaluacionPendiente) && !perfil.evaluacionPendiente && perfil.sesionRecomendada.tipo === "evaluacion";

export const ACCION_REEVALUACION: AccionAbrir = {
  tipo: "abrir",
  tipoSesion: "evaluacion",
  etiqueta: "Empezar",
  descripcion: "Una conversación corta con el tutor para ver cuánto has avanzado desde la última evaluación.",
};

/**
 * «Sesión de hoy»: si hay una en curso, se continúa (la API devolvería esa misma al abrir otra); si no, la que
 * recomienda la API: la evaluación pendiente, la reevaluación, la lección de la unidad actual o una conversación.
 */
export function accionSesionDeHoy(perfil: PerfilSesionDeHoy, sesionEnCurso: Pick<Sesion, "id" | "tipo"> | null): AccionSesionDeHoy {
  if (sesionEnCurso) return { tipo: "continuar", sesionId: sesionEnCurso.id, tipoSesion: sesionEnCurso.tipo, ...CONTINUAR[sesionEnCurso.tipo] };
  if (tocaReevaluacion(perfil)) return ACCION_REEVALUACION;
  const { tipo, unidad } = perfil.sesionRecomendada;
  return accionAbrir(tipo, tipo === "leccion" ? unidad : perfil.unidadActual);
}

/**
 * La otra opción a mano (lección ↔ conversación; con la reevaluación, la sesión de siempre). Nada si hay una en curso
 * o falta la evaluación inicial.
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

/** Una fila de la comparación de una reevaluación (ADR 0015): nombre, «B1 → B2», flecha y lo que se lee en voz alta. */
export type FilaComparacion = CambioDestreza & { nombre: string; niveles: string; flecha: string; etiqueta: string };

const FLECHAS: Record<CambioDestreza["cambio"], string> = { sube: "↑", igual: "→", baja: "↓", no_evaluada: "–", sin_datos: "–" };

/** Las filas de la comparación: las destrezas con algún nivel (antes o ahora) y, al final, el nivel global. */
export function filasComparacion(comparacion: Pick<ComparacionEvaluacion, "destrezas" | "global">): FilaComparacion[] {
  const fila = (nombre: string, c: CambioDestreza): FilaComparacion => ({
    ...c,
    nombre,
    niveles: `${c.antes ?? "—"} → ${c.ahora ?? "—"}`,
    flecha: `${FLECHAS[c.cambio]} ${NOMBRES_CAMBIO[c.cambio]}`,
    etiqueta: `${nombre}: antes ${c.antes ?? "sin evaluar"}, ahora ${c.ahora ?? "sin evaluar"}; ${NOMBRES_CAMBIO[c.cambio]}`,
  });
  return [
    ...comparacion.destrezas.filter((d) => d.antes !== null || d.ahora !== null).map((d) => fila(NOMBRES_DESTREZA[d.destreza], d)),
    fila("Nivel global", comparacion.global),
  ];
}

export const plural = (cantidad: number, singular: string, pluralTexto = `${singular}s`): string =>
  `${cantidad} ${cantidad === 1 ? singular : pluralTexto}`;

/** «Racha: 5 días», «Racha: 5 días (haz hoy tu sesión)» o «Sin racha». */
export function textoRacha(racha: Racha): string {
  if (racha.actual === 0) return "Sin racha";
  return `Racha: ${plural(racha.actual, "día")}${racha.hoy ? "" : " (haz hoy tu sesión)"}`;
}

/** «12 tarjetas por repasar» o «Nada que repasar hoy». */
export function textoPendientes(pendientes: number): string {
  return pendientes > 0 ? `${plural(pendientes, "tarjeta")} por repasar` : "Nada que repasar hoy";
}

export function nombreIdioma(codigo: string, idiomas: readonly Pick<Idioma, "codigo" | "nombre">[] | undefined): string {
  return idiomas?.find((i) => i.codigo === codigo)?.nombre ?? codigo.toUpperCase();
}

export function saludo(hora: number): string {
  if (hora >= 6 && hora < 14) return "Buenos días";
  if (hora >= 14 && hora < 21) return "Buenas tardes";
  return "Buenas noches";
}

/** La zona horaria IANA del teléfono, para `?zona=` (la racha cuenta días locales); por defecto, la de la API. */
export function zonaHoraria(): string | undefined {
  try {
    const zona = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zona && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(zona) ? zona : undefined;
  } catch {
    return undefined;
  }
}

export const NOMBRES_TIPO_SESION: Record<TipoSesion, string> = {
  conversacion: "Conversación",
  leccion: "Lección",
  evaluacion: "Evaluación",
};
