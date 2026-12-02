/**
 * Cómo se enseñan fechas, duraciones y nombres en la interfaz. Todo en español y con la zona horaria del
 * navegador.
 */
import type { EstadoTarjeta } from "@/lib/fsrs";
import type { CategoriaError, EstadoInvitacion, EstadoSesion, GravedadError, Idioma, Modo, TipoSesion } from "@/lib/tipos";

const formatoFecha = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" });
const formatoFechaCorta = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });
const formatoHora = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });

function inicioDelDia(fecha: Date): number {
  return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()).getTime();
}

/** «hoy, 18:40», «ayer, 9:05», «28 nov.» o «28 de noviembre de 2025» si no es de este año. */
export function fechaRelativa(iso: string, ahora: Date = new Date()): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "";
  const dias = Math.round((inicioDelDia(ahora) - inicioDelDia(fecha)) / 86_400_000);
  if (dias === 0) return `hoy, ${formatoHora.format(fecha)}`;
  if (dias === 1) return `ayer, ${formatoHora.format(fecha)}`;
  if (fecha.getFullYear() === ahora.getFullYear()) return formatoFechaCorta.format(fecha);
  return formatoFecha.format(fecha);
}

export function fechaLarga(iso: string): string {
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? "" : formatoFecha.format(fecha);
}

/** «menos de 1 min», «23 min», «1 h 05 min». */
export function duracion(segundos: number | null): string | null {
  if (segundos === null || !Number.isFinite(segundos) || segundos < 0) return null;
  const minutos = Math.round(segundos / 60);
  if (minutos < 1) return "menos de 1 min";
  if (minutos < 60) return `${minutos} min`;
  return `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, "0")} min`;
}

/** «1 error», «3 errores». */
export function plural(cantidad: number, singular: string, pluralTexto = `${singular}s`): string {
  return `${cantidad} ${cantidad === 1 ? singular : pluralTexto}`;
}

export const NOMBRES_MODO: Readonly<Record<Modo, { nombre: string; descripcion: string }>> = {
  perfeccionamiento: {
    nombre: "Perfeccionamiento",
    descripcion: "Ya te defiendes. Conversación libre para sonar natural, con alternativas idiomáticas y role-plays de trabajo.",
  },
  desde_cero: {
    nombre: "Desde cero",
    descripcion: "Empiezas o casi. Frases cortas, unidades del currículo paso a paso y más explicaciones en español.",
  },
};

export const NOMBRES_TIPO_SESION: Readonly<Record<TipoSesion, string>> = {
  conversacion: "Conversación",
  evaluacion: "Evaluación",
  leccion: "Lección",
};

export const NOMBRES_ESTADO_SESION: Readonly<Record<EstadoSesion, string>> = {
  en_curso: "En curso",
  finalizada: "Analizando",
  analizada: "Analizada",
  fallida: "Análisis fallido",
};

export const NOMBRES_GRAVEDAD: Readonly<Record<GravedadError, string>> = {
  menor: "Menor",
  repetido: "Repetido",
  cambia_sentido: "Cambia el sentido",
};

export const NOMBRES_ESTADO_TARJETA: Readonly<Record<EstadoTarjeta, string>> = {
  nueva: "Nueva",
  aprendiendo: "Aprendiendo",
  repaso: "En repaso",
  reaprendiendo: "Reaprendiendo",
};

/** Nombre del idioma de un perfil, o su código en mayúsculas si aún no han llegado los idiomas. */
export const NOMBRES_ESTADO_INVITACION: Readonly<Record<EstadoInvitacion, string>> = {
  pendiente: "Pendiente",
  usada: "Usada",
  revocada: "Anulada",
  caducada: "Caducada",
};

export function nombreIdioma(codigo: string, idiomas: Idioma[] | undefined): string {
  return idiomas?.find((i) => i.codigo === codigo)?.nombre ?? codigo.toUpperCase();
}

/** `en.present-perfect-vs-past-simple` → «present perfect vs past simple». */
export function patronLegible(clavePatron: string): string {
  const sinPrefijo = clavePatron.includes(".") ? clavePatron.slice(clavePatron.indexOf(".") + 1) : clavePatron;
  return sinPrefijo.replace(/[-_.]+/g, " ").trim();
}

/** Nombre de la categoría de error según las del idioma; si no está, la clave legible. */
export function nombreCategoria(clave: string, categorias: CategoriaError[] | undefined): string {
  const encontrada = categorias?.find((c) => c.clave === clave);
  if (encontrada) return encontrada.nombre;
  const legible = patronLegible(clave);
  return legible.charAt(0).toUpperCase() + legible.slice(1);
}
