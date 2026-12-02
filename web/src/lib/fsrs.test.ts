import { DefaultScheduler, State } from "ts-fsrs";
import { describe, expect, it } from "vitest";
import {
  CONFIG_FSRS_POR_DEFECTO,
  crearConfigFsrs,
  curvaDeOlvido,
  diasDeCalendario,
  intervaloDelModelo,
  PESOS_FSRS6,
  recuperabilidad,
  repasar,
  tarjetaNueva,
  vencida,
  type ConfigFsrs,
  type EstadoFsrs,
  type EstadoTarjeta,
  type Nota,
} from "./fsrs";

const MIN = 60_000;
const DIA = 86_400_000;
const INICIO = Date.UTC(2026, 0, 5, 9, 30); // lunes 5 de enero de 2026, 09:30 UTC

/** Un repaso de una secuencia: la nota y cuándo se hace respecto a lo que pide la tarjeta. */
interface Paso {
  nota: Nota;
  /** Minutos de retraso (o adelanto, si es negativo) respecto a `vence`. */
  retraso?: number;
}

const ESTADO_TS: Record<number, EstadoTarjeta> = {
  [State.New]: "nueva",
  [State.Learning]: "aprendiendo",
  [State.Review]: "repaso",
  [State.Relearning]: "reaprendiendo",
};

function casiIgual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
}

/** Pasa la misma secuencia por las dos implementaciones y compara cada repaso. */
async function comparar(pasos: Paso[], config: ConfigFsrs = CONFIG_FSRS_POR_DEFECTO) {
  const referencia = await DefaultScheduler({
    version: "FSRS-6",
    weights: [...config.pesos],
    desiredRetention: config.retencionDeseada,
    maximumInterval: config.intervaloMaximoDias,
    learningSteps: [`${config.pasoAprendizajeMinutos}m`],
    relearningSteps: [`${config.pasoReaprendizajeMinutos}m`],
    enableFuzz: false,
    enableShortTerm: true,
  });
  let suya = referencia.newCard({ now: new Date(INICIO) });
  let nuestra = tarjetaNueva(INICIO);
  const intervalos: number[] = [];

  for (const [i, { nota, retraso = 0 }] of pasos.entries()) {
    const ahora = new Date(Math.max(nuestra.vence.getTime() + retraso * MIN, nuestra.ultimoRepaso?.getTime() ?? INICIO));
    suya = referencia.review({ card: suya, grade: nota, now: ahora }).card;
    const { tarjeta, registro } = repasar(nuestra, nota, ahora, config);
    nuestra = tarjeta;

    const donde = `repaso ${i + 1} (nota ${nota})`;
    expect(nuestra.estado, donde).toBe(ESTADO_TS[suya.state]);
    expect(casiIgual(nuestra.estabilidad, suya.stability), `${donde}: S ${nuestra.estabilidad} ≠ ${suya.stability}`).toBe(true);
    expect(casiIgual(nuestra.dificultad, suya.difficulty), `${donde}: D ${nuestra.dificultad} ≠ ${suya.difficulty}`).toBe(true);
    expect(Math.abs(nuestra.vence.getTime() - suya.dueAt.getTime()), `${donde}: vence`).toBeLessThanOrEqual(1);
    expect(nuestra.repeticiones, donde).toBe(suya.reps);
    expect(nuestra.lapsos, donde).toBe(suya.lapses);
    expect(Math.floor(registro.intervaloDias), donde).toBe(suya.scheduledDays);
    intervalos.push(registro.intervaloDias);
  }
  return { tarjeta: nuestra, intervalos };
}

/** Generador congruencial con semilla: secuencias «al azar» pero siempre las mismas. */
function secuenciaPseudoaleatoria(semilla: number, longitud: number): Paso[] {
  let x = semilla;
  const siguiente = () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    return x / 2_147_483_648;
  };
  return Array.from({ length: longitud }, () => {
    const u = siguiente();
    const nota = (u < 0.15 ? 1 : u < 0.3 ? 2 : u < 0.85 ? 3 : 4) as Nota;
    // A veces antes de tiempo, a veces tarde (hasta 20 días), casi siempre a su hora.
    const v = siguiente();
    const retraso = v < 0.1 ? -Math.floor(siguiente() * 2 * 1440) : v < 0.3 ? Math.floor(siguiente() * 20 * 1440) : 0;
    return { nota, retraso };
  });
}

describe("FSRS-6 frente a ts-fsrs (referencia)", () => {
  const secuencias: Record<string, Paso[]> = {
    "siempre bien": Array.from({ length: 12 }, () => ({ nota: 3 as Nota })),
    "siempre fácil (llega al tope)": Array.from({ length: 12 }, () => ({ nota: 4 as Nota })),
    "siempre difícil": Array.from({ length: 10 }, () => ({ nota: 2 as Nota })),
    "olvidos repetidos": [1, 1, 3, 3, 1, 2, 3, 1, 1, 3, 3, 3].map((nota) => ({ nota: nota as Nota })),
    "aprendizaje con difícil": [2, 2, 1, 2, 3, 3, 2, 3, 4].map((nota) => ({ nota: nota as Nota })),
    "repasos tardíos": [3, 3, 3, 3, 3, 3].map((nota, i) => ({ nota: nota as Nota, retraso: i * 7 * 1440 })),
    "repasos adelantados el mismo día": [
      { nota: 3 },
      { nota: 3, retraso: -1440 },
      { nota: 2, retraso: -2 * 1440 },
      { nota: 4 },
      { nota: 1 },
      { nota: 3 },
    ],
  };

  for (const [nombre, pasos] of Object.entries(secuencias)) {
    it(`da lo mismo con «${nombre}»`, async () => {
      await comparar(pasos);
    });
  }

  for (const semilla of [1, 7, 42, 2026, 31337]) {
    it(`da lo mismo con la secuencia pseudoaleatoria ${semilla}`, async () => {
      await comparar(secuenciaPseudoaleatoria(semilla, 40));
    });
  }

  it("da lo mismo con otra retención, otro tope y otros pasos", async () => {
    const config = crearConfigFsrs({
      retencionDeseada: 0.85,
      intervaloMaximoDias: 60,
      pasoAprendizajeMinutos: 5,
      pasoReaprendizajeMinutos: 30,
    });
    for (const semilla of [3, 99]) await comparar(secuenciaPseudoaleatoria(semilla, 40), config);
    const { intervalos } = await comparar(Array.from({ length: 10 }, () => ({ nota: 4 as Nota })), config);
    expect(Math.max(...intervalos)).toBe(60);
  });
});

describe("tarjetaNueva", () => {
  it("vence ya y acepta Date o milisegundos", () => {
    const desdeNumero = tarjetaNueva(INICIO);
    const desdeFecha = tarjetaNueva(new Date(INICIO));
    expect(desdeNumero).toEqual(desdeFecha);
    expect(desdeNumero).toEqual({
      estabilidad: 0,
      dificultad: 0,
      vence: new Date(INICIO),
      ultimoRepaso: null,
      repeticiones: 0,
      lapsos: 0,
      estado: "nueva",
    });
  });

  it("rechaza una fecha no válida", () => {
    expect(() => tarjetaNueva(Number.NaN)).toThrow(RangeError);
  });
});

describe("repasar", () => {
  it("la primera nota fija la estabilidad y la dificultad iniciales", () => {
    const nueva = tarjetaNueva(INICIO);
    for (const nota of [1, 2, 3, 4] as Nota[]) {
      const { tarjeta } = repasar(nueva, nota, INICIO);
      expect(tarjeta.estabilidad).toBe(PESOS_FSRS6[nota - 1]);
      const d0 = PESOS_FSRS6[4] - Math.exp(PESOS_FSRS6[5] * (nota - 1)) + 1;
      expect(tarjeta.dificultad).toBeCloseTo(Math.min(10, Math.max(1, d0)), 10);
    }
  });

  it("una tarjeta nueva con «otra vez» o «difícil» se queda aprendiendo unos minutos", () => {
    const nueva = tarjetaNueva(INICIO);
    const otraVez = repasar(nueva, 1, INICIO);
    expect(otraVez.tarjeta.estado).toBe("aprendiendo");
    expect(otraVez.tarjeta.vence.getTime() - INICIO).toBe(10 * MIN);
    const dificil = repasar(nueva, 2, INICIO);
    expect(dificil.tarjeta.estado).toBe("aprendiendo");
    expect(dificil.tarjeta.vence.getTime() - INICIO).toBe(15 * MIN);
  });

  it("«bien» y «fácil» la gradúan a días, con «fácil» siempre más lejos", () => {
    const nueva = tarjetaNueva(INICIO);
    const bien = repasar(nueva, 3, INICIO);
    const facil = repasar(nueva, 4, INICIO);
    expect(bien.tarjeta.estado).toBe("repaso");
    expect(bien.registro.intervaloDias).toBe(intervaloDelModelo(PESOS_FSRS6[2]));
    expect(facil.registro.intervaloDias).toBeGreaterThan(bien.registro.intervaloDias);
  });

  it("los intervalos crecen con la nota en una tarjeta en repaso", () => {
    let tarjeta = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    tarjeta = repasar(tarjeta, 3, tarjeta.vence).tarjeta;
    const intervalos = ([2, 3, 4] as Nota[]).map((n) => repasar(tarjeta, n, tarjeta.vence).registro.intervaloDias);
    expect(intervalos[0]).toBeGreaterThanOrEqual(1);
    expect(intervalos[1]).toBeGreaterThan(intervalos[0]);
    expect(intervalos[2]).toBeGreaterThan(intervalos[1]);
  });

  it("olvidar una tarjeta en repaso cuenta un lapso, baja la estabilidad y la pasa a reaprendiendo", () => {
    let tarjeta = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    tarjeta = repasar(tarjeta, 3, tarjeta.vence).tarjeta;
    const { tarjeta: olvidada, registro } = repasar(tarjeta, 1, tarjeta.vence);
    expect(olvidada.estado).toBe("reaprendiendo");
    expect(olvidada.lapsos).toBe(1);
    expect(olvidada.estabilidad).toBeLessThan(tarjeta.estabilidad);
    expect(olvidada.dificultad).toBeGreaterThan(tarjeta.dificultad);
    expect(registro.estadoAnterior).toBe("repaso");
    expect(registro.intervaloDias * 1440).toBeCloseTo(10, 6);
    // Fallar en aprendizaje no es un lapso.
    const enAprendizaje = repasar(tarjetaNueva(INICIO), 1, INICIO).tarjeta;
    expect(repasar(enAprendizaje, 1, enAprendizaje.vence).tarjeta.lapsos).toBe(0);
  });

  it("el registro guarda lo necesario para ajustar los parámetros", () => {
    const primera = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    const cuando = INICIO + 3 * DIA;
    const { registro, tarjeta } = repasar(primera, 3, cuando);
    expect(registro).toMatchObject({
      nota: 3,
      fecha: new Date(cuando),
      estadoAnterior: "repaso",
      diasTranscurridos: 3,
      estabilidad: tarjeta.estabilidad,
      dificultad: tarjeta.dificultad,
    });
    expect(registro.recuperabilidad).toBeCloseTo(curvaDeOlvido(3, primera.estabilidad), 12);
  });

  it("no modifica la tarjeta que recibe", () => {
    const nueva = tarjetaNueva(INICIO);
    const copia = structuredClone(nueva);
    repasar(nueva, 4, INICIO);
    expect(nueva).toEqual(copia);
  });

  it("es determinista: el mismo repaso da siempre lo mismo", () => {
    const tarjeta = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    expect(repasar(tarjeta, 3, INICIO + 5 * DIA)).toEqual(repasar(tarjeta, 3, INICIO + 5 * DIA));
  });

  it("respeta el intervalo máximo", () => {
    const config = crearConfigFsrs({ intervaloMaximoDias: 10 });
    let tarjeta: EstadoFsrs = tarjetaNueva(INICIO);
    for (let i = 0; i < 8; i++) {
      const { tarjeta: siguiente, registro } = repasar(tarjeta, 4, tarjeta.vence, config);
      expect(registro.intervaloDias).toBeLessThanOrEqual(10);
      tarjeta = siguiente;
    }
    expect(tarjeta.vence.getTime() - tarjeta.ultimoRepaso!.getTime()).toBe(10 * DIA);
  });

  it("la dificultad se queda entre 1 y 10 y la estabilidad dentro de sus límites", () => {
    let dificil: EstadoFsrs = tarjetaNueva(INICIO);
    let facil: EstadoFsrs = tarjetaNueva(INICIO);
    for (let i = 0; i < 30; i++) {
      dificil = repasar(dificil, 1, dificil.vence).tarjeta;
      facil = repasar(facil, 4, facil.vence).tarjeta;
    }
    expect(dificil.dificultad).toBeLessThanOrEqual(10);
    expect(dificil.estabilidad).toBeGreaterThanOrEqual(0.001);
    expect(facil.dificultad).toBeGreaterThanOrEqual(1);
    expect(facil.estabilidad).toBeLessThanOrEqual(36_500);
  });

  it("rechaza notas, fechas y tarjetas no válidas", () => {
    const tarjeta = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    expect(() => repasar(tarjeta, 0 as Nota, INICIO)).toThrow(RangeError);
    expect(() => repasar(tarjeta, 5 as Nota, INICIO)).toThrow(RangeError);
    expect(() => repasar(tarjeta, 3, new Date("no es una fecha"))).toThrow(RangeError);
    expect(() => repasar(tarjeta, 3, INICIO - DIA)).toThrow(/anterior a la del último repaso/);
    expect(() => repasar({ ...tarjeta, estabilidad: 0 }, 3, INICIO)).toThrow(RangeError);
    expect(() => repasar({ ...tarjeta, ultimoRepaso: null }, 3, INICIO)).toThrow(RangeError);
    expect(() => repasar({ ...tarjeta, estado: "pausada" as EstadoTarjeta }, 3, INICIO)).toThrow(RangeError);
  });
});

describe("recuperabilidad", () => {
  it("es 0 en una tarjeta nueva y 1 justo después de repasar", () => {
    const nueva = tarjetaNueva(INICIO);
    expect(recuperabilidad(nueva, INICIO + 10 * DIA)).toBe(0);
    const repasada = repasar(nueva, 3, INICIO).tarjeta;
    expect(recuperabilidad(repasada, INICIO)).toBe(1);
  });

  it("vale el 90 % cuando han pasado tantos días como la estabilidad", () => {
    expect(curvaDeOlvido(7, 7)).toBeCloseTo(0.9, 12);
    expect(curvaDeOlvido(123.4, 123.4)).toBeCloseTo(0.9, 12);
  });

  it("baja con los días y coincide con ts-fsrs", async () => {
    const referencia = await DefaultScheduler({ version: "FSRS-6", enableFuzz: false });
    const tarjeta = repasar(tarjetaNueva(INICIO), 3, INICIO).tarjeta;
    let anterior = 1;
    for (const dias of [1, 2, 5, 30, 365]) {
      const r = recuperabilidad(tarjeta, INICIO + dias * DIA);
      expect(r).toBeLessThan(anterior);
      expect(r).toBeCloseTo(referencia.model.forgettingCurve({ stability: tarjeta.estabilidad, difficulty: tarjeta.dificultad }, dias), 7);
      anterior = r;
    }
  });
});

describe("intervaloDelModelo", () => {
  it("con retención 0,9 el intervalo es la estabilidad redondeada, y al menos 1 día", () => {
    expect(intervaloDelModelo(10)).toBe(10);
    expect(intervaloDelModelo(10.6)).toBe(11);
    expect(intervaloDelModelo(0.01)).toBe(1);
  });

  it("más retención, intervalos más cortos", () => {
    expect(intervaloDelModelo(30, 0.95)).toBeLessThan(intervaloDelModelo(30, 0.9));
    expect(intervaloDelModelo(30, 0.8)).toBeGreaterThan(intervaloDelModelo(30, 0.9));
  });
});

describe("diasDeCalendario y vencida", () => {
  it("cuenta días de calendario en UTC, no bloques de 24 horas", () => {
    const tarde = Date.UTC(2026, 0, 5, 23, 59);
    const manana = Date.UTC(2026, 0, 6, 0, 1);
    expect(diasDeCalendario(tarde, manana)).toBe(1);
    expect(diasDeCalendario(Date.UTC(2026, 0, 5, 0, 0), Date.UTC(2026, 0, 5, 23, 59))).toBe(0);
    expect(diasDeCalendario(manana, tarde)).toBe(-1);
    // Cruza el cambio de hora europeo sin desviarse: en UTC no existe.
    expect(diasDeCalendario(Date.UTC(2026, 2, 28, 12), Date.UTC(2026, 2, 30, 12))).toBe(2);
  });

  it("una tarjeta vence cuando llega su fecha", () => {
    const tarjeta = repasar(tarjetaNueva(INICIO), 1, INICIO).tarjeta;
    expect(vencida(tarjeta, tarjeta.vence.getTime() - 1)).toBe(false);
    expect(vencida(tarjeta, tarjeta.vence)).toBe(true);
  });
});

describe("crearConfigFsrs", () => {
  it("completa con los valores por defecto", () => {
    expect(crearConfigFsrs()).toEqual(CONFIG_FSRS_POR_DEFECTO);
    expect(crearConfigFsrs({ retencionDeseada: 0.8 }).retencionDeseada).toBe(0.8);
    expect(CONFIG_FSRS_POR_DEFECTO.retencionDeseada).toBe(0.9);
    expect(PESOS_FSRS6).toHaveLength(21);
  });

  it("rechaza configuraciones sin sentido", () => {
    expect(() => crearConfigFsrs({ pesos: PESOS_FSRS6.slice(0, 19) })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ retencionDeseada: 1 })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ retencionDeseada: 0 })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ intervaloMaximoDias: 0 })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ intervaloMaximoDias: 2.5 })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ pasoAprendizajeMinutos: 0 })).toThrow(RangeError);
    expect(() => crearConfigFsrs({ pasoReaprendizajeMinutos: 1440 })).toThrow(RangeError);
  });
});
