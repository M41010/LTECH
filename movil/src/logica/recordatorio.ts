/**
 * Recordatorio diario, sin módulos nativos: qué se guarda, qué dice la notificación y cuándo sale. La parte que
 * habla con `expo-notifications` está en `src/recordatorio.ts` y solo ejecuta el plan que sale de aquí.
 *
 * - Una notificación local que se repite cada día a la hora elegida (por defecto, 19:00). No hay notificaciones
 *   remotas: nada sale del teléfono.
 * - El texto usa la tarea para mañana de la última sesión, si es reciente (de ayer o de hoy); si no, uno genérico.
 */
import type { Sesion } from "@nucleo/tipos";

export interface AjustesRecordatorio {
  activo: boolean;
  /** 0–23, hora local del teléfono. */
  hora: number;
  /** 0–59. */
  minuto: number;
}

export const RECORDATORIO_POR_DEFECTO: Readonly<AjustesRecordatorio> = { activo: false, hora: 19, minuto: 0 };

/** Paso de los botones para cambiar la hora. */
export const PASO_MINUTOS = 15;

const esEntero = (valor: unknown, min: number, max: number): valor is number =>
  typeof valor === "number" && Number.isInteger(valor) && valor >= min && valor <= max;

/** Lee los ajustes guardados (JSON); cualquier cosa rara vuelve al valor por defecto. */
export function leerAjustesRecordatorio(json: string | null): AjustesRecordatorio {
  if (!json) return { ...RECORDATORIO_POR_DEFECTO };
  try {
    const valor = JSON.parse(json) as Partial<Record<keyof AjustesRecordatorio, unknown>>;
    return {
      activo: valor.activo === true,
      hora: esEntero(valor.hora, 0, 23) ? valor.hora : RECORDATORIO_POR_DEFECTO.hora,
      minuto: esEntero(valor.minuto, 0, 59) ? valor.minuto : RECORDATORIO_POR_DEFECTO.minuto,
    };
  } catch {
    return { ...RECORDATORIO_POR_DEFECTO };
  }
}

/** 19, 0 → «19:00». */
export function textoHora(hora: number, minuto: number): string {
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

/** Mueve la hora `minutos` (positivo o negativo) dando la vuelta al día: 23:45 + 15 → 00:00. */
export function moverHora(ajustes: AjustesRecordatorio, minutos: number): AjustesRecordatorio {
  const total = (((ajustes.hora * 60 + ajustes.minuto + minutos) % 1440) + 1440) % 1440;
  return { ...ajustes, hora: Math.floor(total / 60), minuto: total % 60 };
}

/** La tarea para mañana de la sesión terminada más reciente, con su fecha; `null` si ninguna tiene. */
export function tareaMasReciente(sesiones: readonly (Pick<Sesion, "tareaManana" | "finalizadaEn"> | null | undefined)[]): { tarea: string; fecha: Date } | null {
  let mejor: { tarea: string; fecha: Date } | null = null;
  for (const sesion of sesiones) {
    const tarea = sesion?.tareaManana?.trim();
    const fecha = sesion?.finalizadaEn ? new Date(sesion.finalizadaEn) : null;
    if (!tarea || !fecha || Number.isNaN(fecha.getTime())) continue;
    if (!mejor || fecha > mejor.fecha) mejor = { tarea, fecha };
  }
  return mejor;
}

/** Longitud máxima del cuerpo: las notificaciones cortan el texto largo y en la pantalla bloqueada se lee poco. */
export const LONGITUD_MAXIMA_CUERPO = 160;

function recortar(texto: string, maximo: number): string {
  const limpio = texto.replace(/\s+/g, " ").replace(/\*+/g, "").trim();
  if (limpio.length <= maximo) return limpio;
  const corte = limpio.slice(0, maximo - 1);
  const espacio = corte.lastIndexOf(" ");
  return `${(espacio > maximo * 0.6 ? corte.slice(0, espacio) : corte).replace(/[\s,;:.]+$/, "")}…`;
}

/** Inicio del día local de una fecha. */
const inicioDelDia = (fecha: Date): number => new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()).getTime();

export interface ContenidoRecordatorio {
  titulo: string;
  cuerpo: string;
}

/**
 * Qué dice la notificación. Con una tarea de ayer o de hoy (la del último día que hubo sesión), la tarea; si es más
 * antigua o no hay, un texto genérico. El texto se fija al programar, así que se vuelve a programar al terminar una
 * sesión y al abrir la app.
 */
export function contenidoRecordatorio(tarea: { tarea: string; fecha: Date } | null, ahora: Date): ContenidoRecordatorio {
  const dias = tarea ? Math.round((inicioDelDia(ahora) - inicioDelDia(tarea.fecha)) / 86_400_000) : Infinity;
  if (tarea && dias >= 0 && dias <= 1) {
    return { titulo: "Tu sesión de hoy en LTECH", cuerpo: recortar(`Tarea: ${tarea.tarea}`, LONGITUD_MAXIMA_CUERPO) };
  }
  return { titulo: "Tu sesión de hoy en LTECH", cuerpo: "Un rato con el tutor y tus repasos pendientes. Mantén la racha." };
}

/** Lo que hay que programar: `null` si el recordatorio está desactivado. */
export interface PlanRecordatorio extends ContenidoRecordatorio {
  hora: number;
  minuto: number;
}

export function planRecordatorio(ajustes: AjustesRecordatorio, contenido: ContenidoRecordatorio): PlanRecordatorio | null {
  if (!ajustes.activo) return null;
  return { ...contenido, hora: ajustes.hora, minuto: ajustes.minuto };
}

/** Estado del permiso de notificaciones, ya traducido a lo que la pantalla necesita saber. */
export type EstadoPermiso = "concedido" | "preguntar" | "denegado";

/**
 * A partir de la respuesta de `getPermissionsAsync`: concedido (en iOS también el provisional), se puede preguntar,
 * o denegado del todo (solo se arregla en los ajustes del sistema).
 */
export function estadoPermiso(permiso: { granted: boolean; canAskAgain: boolean; iosEstado?: "autorizado" | "provisional" | "otro" }): EstadoPermiso {
  if (permiso.granted || permiso.iosEstado === "autorizado" || permiso.iosEstado === "provisional") return "concedido";
  return permiso.canAskAgain ? "preguntar" : "denegado";
}
