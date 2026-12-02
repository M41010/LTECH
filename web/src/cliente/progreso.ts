/**
 * Lógica sin React del panel de progreso: periodos, el calendario de actividad, escalas y marcas de los ejes, el
 * escalón de niveles y los textos. Las fechas `Dia` (`AAAA-MM-DD`) ya vienen en la zona del usuario; aquí se tratan
 * como fechas de calendario (medianoche UTC) para no volver a convertirlas.
 */
import { indiceNivel } from "@/lib/mcer";
import { ZONA_POR_DEFECTO, type Dia, type DiaActividad, type PuntoNivel, type Racha } from "@/lib/progreso";
import type { Destreza } from "@/lib/tipos";

const DIA_MS = 86_400_000;

/** La zona horaria del navegador (IANA); si no la da, la de por defecto de la API. */
export function zonaDelNavegador(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ZONA_POR_DEFECTO;
  } catch {
    return ZONA_POR_DEFECTO;
  }
}

/** Hoy (`AAAA-MM-DD`) en `zona`; con una zona que no conoce el navegador, en UTC. */
export function hoyEnZona(zona: string, ahora: Date = new Date()): Dia {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
  } catch {
    return ahora.toISOString().slice(0, 10);
  }
}

/** Milisegundos de la medianoche UTC de un día: sirve de eje x. */
export const msDeDia = (dia: Dia): number => Date.parse(`${dia}T00:00:00Z`);

export const diaDeMs = (ms: number): Dia => new Date(ms).toISOString().slice(0, 10);

export function sumarDias(dia: Dia, dias: number): Dia {
  return diaDeMs(msDeDia(dia) + dias * DIA_MS);
}

/** Día de la semana empezando en lunes: lunes = 0 … domingo = 6. */
export function diaSemana(dia: Dia): number {
  return (new Date(msDeDia(dia)).getUTCDay() + 6) % 7;
}

// ---- Periodo de las series ----

export const PERIODOS = [
  { valor: "3m", nombre: "3 meses", meses: 3 },
  { valor: "6m", nombre: "6 meses", meses: 6 },
  { valor: "1a", nombre: "1 año", meses: 12 },
  { valor: "todo", nombre: "Todo", meses: null },
] as const;
export type Periodo = (typeof PERIODOS)[number]["valor"];
export const PERIODO_POR_DEFECTO: Periodo = "6m";

/**
 * El `desde` de un periodo contado desde `hoy` (meses de calendario; el 31 de un mes corto pasa al último día).
 * `null` para todo el historial.
 */
export function desdeDePeriodo(periodo: Periodo, hoy: Dia): Dia | null {
  const meses = PERIODOS.find((p) => p.valor === periodo)?.meses ?? null;
  if (meses === null) return null;
  const [a, m, d] = hoy.split("-").map(Number) as [number, number, number];
  const primero = new Date(Date.UTC(a, m - 1 - meses, 1));
  const ultimoDelMes = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth() + 1, 0)).getUTCDate();
  primero.setUTCDate(Math.min(d, ultimoDelMes));
  return primero.toISOString().slice(0, 10);
}

// ---- Calendario de actividad ----

/** Minutos a partir de los que un día pasa al nivel 2, 3 y 4 (con alguna sesión ya es 1). */
export const UMBRALES_CALOR = [15, 30, 60] as const;
export type NivelCalor = 0 | 1 | 2 | 3 | 4;

export function nivelCalor({ sesiones, minutos }: Pick<DiaActividad, "sesiones" | "minutos">): NivelCalor {
  if (sesiones <= 0) return 0;
  const superados = UMBRALES_CALOR.filter((u) => minutos >= u).length;
  return (1 + superados) as NivelCalor;
}

/** Qué significa cada nivel del calendario, para la leyenda. */
export const LEYENDA_CALOR: readonly { nivel: NivelCalor; texto: string }[] = [
  { nivel: 0, texto: "Sin sesiones" },
  { nivel: 1, texto: `Menos de ${UMBRALES_CALOR[0]} min` },
  { nivel: 2, texto: `${UMBRALES_CALOR[0]}–${UMBRALES_CALOR[1] - 1} min` },
  { nivel: 3, texto: `${UMBRALES_CALOR[1]}–${UMBRALES_CALOR[2] - 1} min` },
  { nivel: 4, texto: `${UMBRALES_CALOR[2]} min o más` },
];

/**
 * Los días en columnas de semanas (de lunes a domingo, la más antigua a la izquierda). Los huecos de la primera
 * semana (antes del primer día) y de la última (después de hoy) son `null`. Los días deben venir seguidos y en orden.
 */
export function semanasCalendario<T extends { dia: Dia }>(dias: readonly T[]): (T | null)[][] {
  if (!dias.length) return [];
  const semanas: (T | null)[][] = [];
  let actual: (T | null)[] = Array.from({ length: diaSemana(dias[0]!.dia) }, () => null);
  for (const d of dias) {
    actual.push(d);
    if (actual.length === 7) {
      semanas.push(actual);
      actual = [];
    }
  }
  if (actual.length) semanas.push([...actual, ...Array.from({ length: 7 - actual.length }, () => null)]);
  return semanas;
}

/**
 * Etiquetas de mes sobre el calendario: en la columna de la semana donde cae el día 1 (o en la primera si el mes
 * ya había empezado), y solo si hay sitio desde la anterior (`separacion` columnas).
 */
export function etiquetasMeses<T extends { dia: Dia }>(semanas: readonly (T | null)[][], separacion = 3): { columna: number; mes: string }[] {
  const nombre = new Intl.DateTimeFormat("es-ES", { month: "short", timeZone: "UTC" });
  const etiquetas: { columna: number; mes: string }[] = [];
  semanas.forEach((semana, columna) => {
    const dias = semana.filter((d): d is T => d !== null);
    const inicioMes = dias.find((d) => d.dia.endsWith("-01")) ?? (columna === 0 ? dias[0] : undefined);
    if (!inicioMes) return;
    const anterior = etiquetas.at(-1);
    if (anterior && columna - anterior.columna < separacion) {
      // La primera columna cede si el mes siguiente empieza enseguida.
      if (anterior.columna === 0) etiquetas.pop();
      else return;
    }
    etiquetas.push({ columna, mes: nombre.format(new Date(msDeDia(inicioMes.dia))).replace(".", "") });
  });
  return etiquetas;
}

// ---- Escalas y ejes ----

export type Escala = ((valor: number) => number) & { dominio: [number, number]; rango: [number, number] };

/** Escala lineal de `dominio` a `rango`. Con un dominio de ancho cero, todo va al principio del rango. */
export function escalaLineal(dominio: [number, number], rango: [number, number]): Escala {
  const [d0, d1] = dominio;
  const [r0, r1] = rango;
  const ancho = d1 - d0;
  const f = ((v: number) => (ancho === 0 ? r0 : r0 + ((v - d0) / ancho) * (r1 - r0))) as Escala;
  f.dominio = dominio;
  f.rango = rango;
  return f;
}

/**
 * Marcas «redondas» de 0 a un máximo que cubre `maximo` (1, 2, 5 × 10ⁿ), unas `objetivo`. Para recuentos: nunca
 * fracciones (con máximos pequeños, de 1 en 1).
 */
export function marcasEje(maximo: number, objetivo = 4): number[] {
  if (!(maximo > 0)) return [0, 1];
  const bruto = maximo / objetivo;
  const potencia = 10 ** Math.floor(Math.log10(bruto));
  const paso = Math.max(1, ([1, 2, 5, 10].map((m) => m * potencia).find((p) => p >= bruto) ?? 10 * potencia));
  const tope = Math.ceil(maximo / paso) * paso;
  const marcas: number[] = [];
  for (let v = 0; v <= tope + paso / 2; v += paso) marcas.push(Math.round(v));
  return marcas;
}

/** Hasta `cuantas` posiciones repartidas (siempre la primera y la última) para las etiquetas del eje x. */
export function indicesRepartidos(total: number, cuantas: number): number[] {
  if (total <= 0) return [];
  if (total <= cuantas) return Array.from({ length: total }, (_, i) => i);
  const paso = (total - 1) / (cuantas - 1);
  return [...new Set(Array.from({ length: cuantas }, (_, i) => Math.round(i * paso)))];
}

/** El índice del valor de `xs` (ordenado) más cercano a `x`. */
export function indiceMasCercano(xs: readonly number[], x: number): number {
  let mejor = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - x) < Math.abs(xs[mejor]! - x)) mejor = i;
  return mejor;
}

// ---- Niveles ----

export type SerieNivel = Destreza | "global";

/** Nivel de una evaluación en una destreza (o el global) como índice 0 (A1) … 5 (C2); `null` sin evaluar. */
export function indiceEnPunto(punto: PuntoNivel, serie: SerieNivel): number | null {
  const nivel = serie === "global" ? punto.global : punto.niveles[serie];
  return nivel ? indiceNivel(nivel) : null;
}

/**
 * Tramos del escalón de una serie: cada evaluación con nivel mantiene ese nivel hasta la siguiente con nivel (o
 * hasta `fin`). Las que no evalúan la destreza no cortan el tramo. `inicio` recorta la evaluación anterior al
 * periodo, que llega para decir de qué nivel se partía.
 */
export function tramosEscalon(
  puntos: readonly PuntoNivel[],
  serie: SerieNivel,
  inicio: number,
  fin: number,
): { desde: number; hasta: number; indice: number; punto: PuntoNivel }[] {
  const conNivel = puntos
    .map((punto) => ({ punto, indice: indiceEnPunto(punto, serie), ms: Date.parse(punto.fecha) }))
    .filter((p): p is { punto: PuntoNivel; indice: number; ms: number } => p.indice !== null);
  return conNivel.map((p, i) => ({
    desde: Math.max(p.ms, inicio),
    hasta: Math.max(Math.max(p.ms, inicio), i + 1 < conNivel.length ? conNivel[i + 1]!.ms : fin),
    indice: p.indice,
    punto: p.punto,
  }));
}

/** Las series con algún nivel en el periodo: el global y las destrezas evaluadas alguna vez. */
export function seriesConNivel(puntos: readonly PuntoNivel[], destrezas: readonly Destreza[]): SerieNivel[] {
  return (["global", ...destrezas] as SerieNivel[]).filter((s) => puntos.some((p) => indiceEnPunto(p, s) !== null));
}

// ---- Textos ----

const formatoDiaCorto = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
const formatoDiaLargo = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** «2 dic». */
export const diaCorto = (dia: Dia): string => formatoDiaCorto.format(new Date(msDeDia(dia))).replace(".", "");
/** «miércoles, 2 de diciembre». */
export const diaLargo = (dia: Dia): string => formatoDiaLargo.format(new Date(msDeDia(dia)));

/** «hoy», «ayer» o «28 nov». */
export function diaRelativo(dia: Dia, hoy: Dia): string {
  if (dia === hoy) return "hoy";
  if (dia === sumarDias(hoy, -1)) return "ayer";
  return diaCorto(dia);
}

/** «1 día», «12 días». */
export const dias = (n: number): string => `${n} ${n === 1 ? "día" : "días"}`;

/** Qué decir de la racha actual. */
export function textoRacha(racha: Racha): string {
  if (racha.actual === 0) return racha.maxima > 0 ? "Sin racha ahora mismo: una sesión hoy empieza otra." : "Aún no tienes racha.";
  if (racha.hoy) return racha.actual === 1 ? "Hoy ya has hecho tu sesión." : `${racha.actual} días seguidos, hoy incluido.`;
  return racha.actual === 1
    ? "Ayer hiciste sesión: haz hoy otra para seguir la racha."
    : `${racha.actual} días seguidos hasta ayer. Haz hoy una sesión para no perderla.`;
}

/** Para una línea: «Racha: 3 días», «Racha: 3 días (haz hoy tu sesión)», «Sin racha». */
export function textoRachaCorto(racha: Racha): string {
  if (racha.actual === 0) return "Sin racha";
  return `Racha: ${dias(racha.actual)}${racha.hoy ? "" : " (haz hoy tu sesión)"}`;
}

/** 0,75 → «75 %». */
export function porcentaje(tasa: number | null): string {
  if (tasa === null || !Number.isFinite(tasa)) return "—";
  return `${Math.round(tasa * 100)} %`;
}

/** 135 → «2 h 15 min»; 40 → «40 min»; 0 → «0 min». */
export function minutosLegibles(minutos: number): string {
  if (minutos < 60) return `${minutos} min`;
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Resumen textual de la actividad, para el lector de pantalla y el pie del calendario. */
export function resumenActividad(diasActividad: readonly DiaActividad[]): string {
  const conSesion = diasActividad.filter((d) => d.sesiones > 0);
  const minutos = conSesion.reduce((s, d) => s + d.minutos, 0);
  if (!conSesion.length) return `Ninguna sesión en los últimos ${diasActividad.length} días.`;
  const mejor = conSesion.reduce((a, b) => (b.minutos > a.minutos ? b : a));
  return `${dias(conSesion.length)} con sesión de los últimos ${diasActividad.length}, ${minutosLegibles(minutos)} en total. El día más largo: ${diaLargo(mejor.dia)}, ${minutosLegibles(mejor.minutos)}.`;
}
