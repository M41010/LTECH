/**
 * Tarjetas de vocabulario: conversión entre las filas de `tarjetas_vocabulario` y el estado de FSRS del núcleo,
 * y qué se guarda al repasar una (ADR 0006, ADR 0009). Lógica pura, sin base de datos.
 */
import { type EstadoFsrs, type EstadoTarjeta, type Nota, repasar } from "@nucleo/fsrs";
import type { TarjetaVocabulario } from "@nucleo/tipos";

export type FilaTarjeta = {
  id: string;
  expresion: string;
  traduccion: string;
  ejemplo: string;
  estado: EstadoTarjeta;
  estabilidad: number;
  dificultad: number;
  vence: Date;
  ultimo_repaso: Date | null;
  repeticiones: number;
  lapsos: number;
  creada_en: Date;
};

export const COLUMNAS_TARJETA =
  "t.id, t.expresion, t.traduccion, t.ejemplo, t.estado, t.estabilidad, t.dificultad, t.vence, t.ultimo_repaso, t.repeticiones, t.lapsos, t.creada_en";

export const aTarjeta = (f: FilaTarjeta): TarjetaVocabulario => ({
  id: f.id,
  expresion: f.expresion,
  traduccion: f.traduccion,
  ejemplo: f.ejemplo,
  estado: f.estado,
  vence: f.vence.toISOString(),
  estabilidad: f.estabilidad,
  dificultad: f.dificultad,
  ultimoRepaso: f.ultimo_repaso?.toISOString() ?? null,
  repeticiones: f.repeticiones,
  lapsos: f.lapsos,
  creadaEn: f.creada_en.toISOString(),
});

export const estadoFsrsDe = (f: FilaTarjeta): EstadoFsrs => ({
  estabilidad: f.estabilidad,
  dificultad: f.dificultad,
  vence: f.vence,
  ultimoRepaso: f.ultimo_repaso,
  repeticiones: f.repeticiones,
  lapsos: f.lapsos,
  estado: f.estado,
});

/** Lo que se escribe en `repasos_tarjeta`. */
export type RegistroRepasoFila = {
  nota: Nota;
  repasadaEn: Date;
  estabilidadAntes: number;
  dificultadAntes: number;
  diasTranscurridos: number;
};

export type RepasoAplicado = {
  /** El estado nuevo, para el `UPDATE` de la tarjeta. */
  tarjeta: EstadoFsrs;
  registro: RegistroRepasoFila;
  /** Intervalo programado, en días (fraccionario en los pasos de aprendizaje). */
  intervaloDias: number;
};

/**
 * Aplica `repasar` del núcleo a una tarjeta guardada. Si el reloj de este proceso va por detrás del último
 * repaso (otra copia de la API con la hora algo adelantada), se toma el último repaso como «ahora»: `repasar`
 * no admite fechas anteriores y unos segundos no cambian la planificación.
 */
export function aplicarRepaso(fila: FilaTarjeta, nota: Nota, ahora: Date): RepasoAplicado {
  const anterior = estadoFsrsDe(fila);
  const momento =
    anterior.ultimoRepaso && anterior.ultimoRepaso.getTime() > ahora.getTime() ? anterior.ultimoRepaso : ahora;
  const { tarjeta, registro } = repasar(anterior, nota, momento);
  return {
    tarjeta,
    registro: {
      nota,
      repasadaEn: registro.fecha,
      estabilidadAntes: anterior.estabilidad,
      dificultadAntes: anterior.dificultad,
      diasTranscurridos: registro.diasTranscurridos,
    },
    intervaloDias: registro.intervaloDias,
  };
}

/**
 * Patrón de `ILIKE` que busca `texto` tal cual en cualquier parte: escapa `\`, `%` y `_` (el escape por
 * defecto de PostgreSQL es `\`). `null` si no hay nada que buscar.
 */
export function patronBusqueda(texto: string | undefined): string | null {
  const limpio = texto?.trim() ?? "";
  if (limpio === "") return null;
  return `%${limpio.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
