/**
 * FSRS-6 (Free Spaced Repetition Scheduler): repaso espaciado de las tarjetas de vocabulario (ADR 0006).
 * Núcleo compartido (ADR 0002): sin dependencias, sin aleatoriedad, sin reloj propio (`ahora` llega
 * siempre como argumento) y sin estado global. Funciones puras: no modifican la tarjeta que reciben.
 *
 * Referencias:
 * - Fórmulas: https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm (FSRS-6).
 * - Implementación de referencia: `ts-fsrs` 6 (`DefaultScheduler({ version: "FSRS-6" })`). Solo es
 *   dependencia de desarrollo: `fsrs.test.ts` comprueba que ambas dan los mismos estados, estabilidad,
 *   dificultad e intervalos para varias secuencias de notas.
 *
 * Modelo de memoria (S = estabilidad en días, D = dificultad 1–10, R = recuperabilidad, G = nota 1–4):
 *   R(t, S)   = (1 + f·t/S)^(−w20),  f = 0,9^(−1/w20) − 1      (así R(S, S) = 90 %)
 *   I(r, S)   = S/f · (r^(−1/w20) − 1), redondeado y al menos 1 día
 *   S0(G)     = w[G−1]
 *   D0(G)     = w4 − e^(w5·(G−1)) + 1, en [1, 10]
 *   D'        = D + ΔD·(10 − D)/9, ΔD = −w6·(G − 3)            (amortiguación lineal)
 *   D''       = w7·D0(4) + (1 − w7)·D', en [1, 10]             (reversión a la media; D0(4) sin acotar)
 *   Acierto   S' = S·(1 + e^w8·(11 − D)·S^(−w9)·(e^(w10·(1−R)) − 1)·[w15 si G=2]·[w16 si G=4])
 *   Fallo     S' = min(w11·D^(−w12)·((S+1)^w13 − 1)·e^(w14·(1−R)),  S / e^(w17·w18))
 *   Mismo día S' = S·e^(w17·(G − 3 + w18))·S^(−w19), con el factor ≥ 1 si G ≥ 2
 * S se mantiene en [0,001, 36 500].
 *
 * Planificación (lo que no es el modelo, sino cómo se usa):
 * - Los días transcurridos `t` son días **de calendario en UTC** entre el último repaso y ahora (igual
 *   que ts-fsrs con FSRS-6). Si `t = 0` se usa la fórmula del mismo día.
 * - Un único paso de aprendizaje y uno de reaprendizaje (10 min por defecto). Con un solo paso no hace
 *   falta guardar en qué paso va la tarjeta, así que el estado cabe en las columnas de
 *   `tarjetas_vocabulario`. En `nueva`, `aprendiendo` y `reaprendiendo`: «Otra vez» → el paso; «Difícil»
 *   → 1,5 × el paso; «Bien» y «Fácil» → intervalo del modelo (al menos 1 día) y la tarjeta pasa a
 *   `repaso`. En `repaso`, «Otra vez» → paso de reaprendizaje (y cuenta un lapso); el resto, el modelo.
 * - Los intervalos de las notas son crecientes: si «Difícil» da N días, «Bien» da al menos N + 1, y
 *   «Fácil» al menos uno más que «Bien» (como ts-fsrs y Anki).
 * - Sin *fuzz*: el mismo repaso da siempre el mismo resultado.
 * - Tope de intervalo configurable (`intervaloMaximoDias`).
 */

// ---- Tipos ----

export const ESTADOS_TARJETA = ["nueva", "aprendiendo", "repaso", "reaprendiendo"] as const;
export type EstadoTarjeta = (typeof ESTADOS_TARJETA)[number];

/** 1 = otra vez (no la recordaba), 2 = difícil, 3 = bien, 4 = fácil. */
export type Nota = 1 | 2 | 3 | 4;
export const NOTAS: readonly Nota[] = [1, 2, 3, 4];
export const NOMBRES_NOTA: Readonly<Record<Nota, string>> = { 1: "Otra vez", 2: "Difícil", 3: "Bien", 4: "Fácil" };

/** Un instante: `Date` o milisegundos desde 1970 (UTC). */
export type Instante = Date | number;

/** Estado de planificación de una tarjeta. Coincide con las columnas de `tarjetas_vocabulario`. */
export interface EstadoFsrs {
  /** Días hasta que la probabilidad de recordarla baja al 90 %. 0 en una tarjeta nueva. */
  estabilidad: number;
  /** 1 (fácil) a 10 (difícil). 0 en una tarjeta nueva. */
  dificultad: number;
  /** Cuándo toca repasarla. */
  vence: Date;
  ultimoRepaso: Date | null;
  repeticiones: number;
  /** Veces que se olvidó estando ya en `repaso`. */
  lapsos: number;
  estado: EstadoTarjeta;
}

/** Lo que se guarda de cada repaso en `repasos_tarjeta` (para ajustar los parámetros más adelante). */
export interface RegistroRepaso {
  nota: Nota;
  fecha: Date;
  /** Estado de la tarjeta antes del repaso. */
  estadoAnterior: EstadoTarjeta;
  /** Días de calendario (UTC) desde el repaso anterior; 0 si era nueva. */
  diasTranscurridos: number;
  /** Probabilidad estimada de recordarla en el momento del repaso, antes de contestar (0 si era nueva). */
  recuperabilidad: number;
  /** Intervalo programado, en días (fraccionario en los pasos de aprendizaje). */
  intervaloDias: number;
  /** Estabilidad y dificultad tras el repaso. */
  estabilidad: number;
  dificultad: number;
}

export interface ResultadoRepaso {
  tarjeta: EstadoFsrs;
  registro: RegistroRepaso;
}

export interface ConfigFsrs {
  /** Los 21 parámetros de FSRS-6. */
  pesos: readonly number[];
  /** Probabilidad de recordar con la que se programa el siguiente repaso, en (0, 1). */
  retencionDeseada: number;
  /** Tope del intervalo, en días enteros. */
  intervaloMaximoDias: number;
  /** Paso de aprendizaje (tarjetas nuevas), en minutos. */
  pasoAprendizajeMinutos: number;
  /** Paso de reaprendizaje (tras olvidar una tarjeta en repaso), en minutos. */
  pasoReaprendizajeMinutos: number;
}

// ---- Constantes ----

/** Parámetros por defecto publicados de FSRS-6 (w0 … w20). */
export const PESOS_FSRS6: readonly number[] = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629,
  1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
]);

export const CONFIG_FSRS_POR_DEFECTO: Readonly<ConfigFsrs> = Object.freeze({
  pesos: PESOS_FSRS6,
  retencionDeseada: 0.9,
  intervaloMaximoDias: 36500,
  pasoAprendizajeMinutos: 10,
  pasoReaprendizajeMinutos: 10,
});

const MS_POR_DIA = 86_400_000;
const ESTABILIDAD_MIN = 0.001;
const ESTABILIDAD_MAX = 36_500;
const DIFICULTAD_MIN = 1;
const DIFICULTAD_MAX = 10;
/** A partir de este intervalo (en días) la tarjeta sale de aprendizaje. */
const INTERVALO_GRADUACION = 1;

// ---- Configuración ----

/**
 * Configuración completa a partir de una parcial. Lanza `RangeError` si algún valor no tiene sentido:
 * mejor fallar al arrancar que programar repasos absurdos.
 */
export function crearConfigFsrs(parcial: Partial<ConfigFsrs> = {}): ConfigFsrs {
  const config = { ...CONFIG_FSRS_POR_DEFECTO, ...parcial };
  if (config.pesos.length !== 21 || !config.pesos.every(Number.isFinite)) {
    throw new RangeError("FSRS-6 necesita exactamente 21 parámetros numéricos.");
  }
  if (!(config.retencionDeseada > 0 && config.retencionDeseada < 1)) {
    throw new RangeError("La retención deseada debe estar entre 0 y 1 (sin incluirlos).");
  }
  if (!Number.isSafeInteger(config.intervaloMaximoDias) || config.intervaloMaximoDias < 1) {
    throw new RangeError("El intervalo máximo debe ser un número entero de días, 1 o más.");
  }
  for (const paso of [config.pasoAprendizajeMinutos, config.pasoReaprendizajeMinutos]) {
    if (!(Number.isFinite(paso) && paso > 0 && paso < INTERVALO_GRADUACION * 1440)) {
      throw new RangeError("Los pasos de aprendizaje deben durar más de 0 minutos y menos de un día.");
    }
  }
  return config;
}

// ---- Tiempo ----

function aFecha(instante: Instante): Date {
  const fecha = new Date(typeof instante === "number" ? instante : instante.getTime());
  if (Number.isNaN(fecha.getTime())) throw new RangeError("La fecha del repaso no es válida.");
  return fecha;
}

/** Días de calendario en UTC entre dos instantes (`hasta` − `desde`); negativo si `hasta` es anterior. */
export function diasDeCalendario(desde: Instante, hasta: Instante): number {
  const a = aFecha(desde);
  const b = aFecha(hasta);
  const diaA = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const diaB = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((diaB - diaA) / MS_POR_DIA);
}

// ---- Modelo de memoria ----

const acotar = (valor: number, min: number, max: number) => Math.min(max, Math.max(min, valor));

function factorCurva(pesos: readonly number[]): number {
  return Math.pow(0.9, -1 / pesos[20]) - 1;
}

/** Probabilidad de recordar tras `dias` días con estabilidad `estabilidad`. */
export function curvaDeOlvido(dias: number, estabilidad: number, pesos: readonly number[] = PESOS_FSRS6): number {
  return Math.pow(1 + (factorCurva(pesos) * dias) / estabilidad, -pesos[20]);
}

/** Intervalo del modelo, en días enteros (al menos 1), para que R baje a `retencion`. Sin tope máximo. */
export function intervaloDelModelo(
  estabilidad: number,
  retencion: number = CONFIG_FSRS_POR_DEFECTO.retencionDeseada,
  pesos: readonly number[] = PESOS_FSRS6,
): number {
  const dias = (estabilidad / factorCurva(pesos)) * (Math.pow(retencion, -1 / pesos[20]) - 1);
  return Math.max(Math.round(dias), 1);
}

function dificultadInicialSinAcotar(w: readonly number[], nota: Nota): number {
  return w[4] - Math.exp(w[5] * (nota - 1)) + 1;
}

interface Memoria {
  estabilidad: number;
  dificultad: number;
}

/** Memoria tras contestar `nota` (sin la parte de planificación). */
function siguienteMemoria(
  w: readonly number[],
  anterior: Memoria | null,
  nota: Nota,
  dias: number,
  r: number,
): Memoria {
  if (anterior === null) {
    return {
      estabilidad: acotar(w[nota - 1], ESTABILIDAD_MIN, ESTABILIDAD_MAX),
      dificultad: acotar(dificultadInicialSinAcotar(w, nota), DIFICULTAD_MIN, DIFICULTAD_MAX),
    };
  }
  const { estabilidad: s, dificultad: d } = anterior;

  const amortiguada = d + (-w[6] * (nota - 3) * (10 - d)) / 9;
  const revertida = w[7] * dificultadInicialSinAcotar(w, 4) + (1 - w[7]) * amortiguada;
  const dificultad = acotar(revertida, DIFICULTAD_MIN, DIFICULTAD_MAX);

  let estabilidad: number;
  if (dias === 0) {
    // Repaso el mismo día: el olvido apenas ha empezado y la fórmula general no sirve.
    const incremento = Math.exp(w[17] * (nota - 3 + w[18])) * Math.pow(s, -w[19]);
    estabilidad = s * (nota >= 2 ? Math.max(incremento, 1) : incremento);
  } else if (nota === 1) {
    const trasOlvido = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
    // Olvidar nunca deja la tarjeta más estable que un fallo el mismo día.
    estabilidad = Math.min(trasOlvido, s / Math.exp(w[17] * w[18]));
  } else {
    const penalizacion = nota === 2 ? w[15] : 1;
    const bonificacion = nota === 4 ? w[16] : 1;
    estabilidad =
      s *
      (1 +
        Math.exp(w[8]) *
          (11 - d) *
          Math.pow(s, -w[9]) *
          (Math.exp(w[10] * (1 - r)) - 1) *
          penalizacion *
          bonificacion);
  }
  return { estabilidad: acotar(estabilidad, ESTABILIDAD_MIN, ESTABILIDAD_MAX), dificultad };
}

// ---- Planificación ----

/** Una tarjeta recién creada: vence ya. */
export function tarjetaNueva(ahora: Instante): EstadoFsrs {
  return {
    estabilidad: 0,
    dificultad: 0,
    vence: aFecha(ahora),
    ultimoRepaso: null,
    repeticiones: 0,
    lapsos: 0,
    estado: "nueva",
  };
}

/** Días de un paso en minutos, redondeado al segundo. */
function pasoEnDias(minutos: number): number {
  return Math.round(minutos * 60) / 60 / 1440;
}

/**
 * Hace crecer los intervalos con la nota: cada intervalo de un día o más queda al menos un día por
 * encima del de la nota anterior (con el tope máximo), y los de menos de un día nunca bajan.
 */
function intervaloCreciente(candidatos: readonly number[], maximo: number): number {
  let dias: number | undefined;
  let menosDeUnDia = candidatos[0];
  for (const candidato of candidatos) {
    if (candidato >= 1) dias = Math.min(dias === undefined ? candidato : Math.max(candidato, dias + 1), maximo);
    else if (dias === undefined) menosDeUnDia = Math.max(candidato, menosDeUnDia);
  }
  return dias ?? menosDeUnDia;
}

function validarTarjeta(tarjeta: EstadoFsrs): void {
  if (!ESTADOS_TARJETA.includes(tarjeta.estado)) throw new RangeError(`Estado de tarjeta desconocido: ${tarjeta.estado}.`);
  if (tarjeta.estado === "nueva") return;
  if (!(tarjeta.estabilidad >= ESTABILIDAD_MIN && tarjeta.dificultad >= DIFICULTAD_MIN && tarjeta.dificultad <= DIFICULTAD_MAX)) {
    throw new RangeError("La tarjeta tiene una estabilidad o una dificultad fuera de rango.");
  }
  if (tarjeta.ultimoRepaso === null) throw new RangeError("Una tarjeta ya repasada debe tener fecha del último repaso.");
}

/**
 * Aplica un repaso. Devuelve la tarjeta nueva y el registro del repaso; no modifica la que recibe.
 * Lanza `RangeError` si la nota, la fecha o la tarjeta no son válidas, o si `ahora` es anterior al
 * último repaso.
 */
export function repasar(
  tarjeta: EstadoFsrs,
  nota: Nota,
  ahora: Instante,
  config: ConfigFsrs = CONFIG_FSRS_POR_DEFECTO,
): ResultadoRepaso {
  if (!NOTAS.includes(nota)) throw new RangeError("La nota debe ser 1, 2, 3 o 4.");
  validarTarjeta(tarjeta);
  const fecha = aFecha(ahora);
  const w = config.pesos;
  const esNueva = tarjeta.estado === "nueva";

  const dias = esNueva ? 0 : diasDeCalendario(tarjeta.ultimoRepaso!, fecha);
  if (dias < 0) throw new RangeError("La fecha del repaso es anterior a la del último repaso.");
  const r = esNueva ? 0 : curvaDeOlvido(dias, tarjeta.estabilidad, w);
  const anterior = esNueva ? null : { estabilidad: tarjeta.estabilidad, dificultad: tarjeta.dificultad };
  const memoria = (n: Nota) => siguienteMemoria(w, anterior, n, dias, r);

  // Intervalo propuesto para cada nota (antes de hacerlos crecientes y aplicar el tope).
  const enRepaso = tarjeta.estado === "repaso";
  const pasoMinutos =
    esNueva || tarjeta.estado === "aprendiendo" ? config.pasoAprendizajeMinutos : config.pasoReaprendizajeMinutos;
  const delModelo = (n: Nota) => intervaloDelModelo(memoria(n).estabilidad, config.retencionDeseada, w);
  const candidato = (n: Nota): number => {
    if (n === 1) return pasoEnDias(pasoMinutos);
    if (n === 2 && !enRepaso) return pasoEnDias(pasoMinutos * 1.5);
    return Math.max(delModelo(n), INTERVALO_GRADUACION);
  };
  const candidatos = NOTAS.slice(0, nota).map(candidato);
  const intervaloDias = intervaloCreciente(candidatos, config.intervaloMaximoDias);

  const nueva = memoria(nota);
  let estado: EstadoTarjeta = "repaso";
  if (intervaloDias < INTERVALO_GRADUACION) {
    estado = esNueva ? "aprendiendo" : enRepaso ? "reaprendiendo" : tarjeta.estado;
  }

  return {
    tarjeta: {
      estabilidad: nueva.estabilidad,
      dificultad: nueva.dificultad,
      vence: new Date(fecha.getTime() + Math.round(intervaloDias * MS_POR_DIA)),
      ultimoRepaso: fecha,
      repeticiones: tarjeta.repeticiones + 1,
      lapsos: tarjeta.lapsos + (enRepaso && nota === 1 ? 1 : 0),
      estado,
    },
    registro: {
      nota,
      fecha,
      estadoAnterior: tarjeta.estado,
      diasTranscurridos: dias,
      recuperabilidad: r,
      intervaloDias,
      estabilidad: nueva.estabilidad,
      dificultad: nueva.dificultad,
    },
  };
}

/**
 * Probabilidad (0–1) de recordar la tarjeta en `ahora`. Con los mismos días de calendario que usa
 * `repasar`, así que no baja dentro del mismo día. 0 en una tarjeta nueva (no hay recuerdo que medir).
 */
export function recuperabilidad(
  tarjeta: EstadoFsrs,
  ahora: Instante,
  config: ConfigFsrs = CONFIG_FSRS_POR_DEFECTO,
): number {
  if (tarjeta.estado === "nueva" || tarjeta.ultimoRepaso === null || tarjeta.estabilidad <= 0) return 0;
  const dias = Math.max(0, diasDeCalendario(tarjeta.ultimoRepaso, ahora));
  return curvaDeOlvido(dias, tarjeta.estabilidad, config.pesos);
}

/** Si la tarjeta toca repasarla en `ahora`. */
export function vencida(tarjeta: EstadoFsrs, ahora: Instante): boolean {
  return tarjeta.vence.getTime() <= aFecha(ahora).getTime();
}
