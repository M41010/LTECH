import { describe, expect, it } from "vitest";
import { repasar, tarjetaNueva } from "@/lib/fsrs";
import type { TarjetaVocabulario } from "@/lib/tipos";
import {
  accionDeTecla,
  accionTrasError,
  type EstadoRepaso,
  estadoInicialRepaso,
  formatearIntervalo,
  intervalosPorNota,
  reducirRepaso,
  repasadas,
  type Tecla,
  tarjetaActual,
} from "./repaso";

const AHORA = new Date("2026-12-02T18:00:00Z");

function tarjeta(id: string, parcial: Partial<TarjetaVocabulario> = {}): TarjetaVocabulario {
  return {
    id,
    expresion: `expresión ${id}`,
    traduccion: `traducción ${id}`,
    ejemplo: "",
    estado: "nueva",
    vence: "2026-12-01T10:00:00.000Z",
    estabilidad: 0,
    dificultad: 0,
    ultimoRepaso: null,
    repeticiones: 0,
    lapsos: 0,
    creadaEn: "2026-12-01T10:00:00.000Z",
    ...parcial,
  };
}

/** Una tarjeta tal como la devolvería la API tras repasarla con `notas` desde nueva. */
function tarjetaRepasada(notas: (1 | 2 | 3 | 4)[], desde: Date): TarjetaVocabulario {
  let estado = tarjetaNueva(desde);
  let momento = desde;
  for (const nota of notas) {
    estado = repasar(estado, nota, momento).tarjeta;
    momento = estado.vence;
  }
  return tarjeta("r", {
    estado: estado.estado,
    estabilidad: estado.estabilidad,
    dificultad: estado.dificultad,
    vence: estado.vence.toISOString(),
    ultimoRepaso: estado.ultimoRepaso?.toISOString() ?? null,
    repeticiones: estado.repeticiones,
    lapsos: estado.lapsos,
  });
}

describe("intervalosPorNota", () => {
  it("una tarjeta nueva: 10 min, 15 min y el modelo (2 días con «Bien» por defecto, ADR 0009)", () => {
    const intervalos = intervalosPorNota(tarjeta("a"), AHORA);
    expect(intervalos).not.toBeNull();
    expect(intervalos?.[1]).toBeCloseTo(10 / 1440, 10);
    expect(intervalos?.[2]).toBeCloseTo(15 / 1440, 10);
    expect(intervalos?.[3]).toBe(2);
    expect(intervalos?.[4]).toBeGreaterThan(2);
  });

  it("coincide con repasar del núcleo para una tarjeta ya en repaso, y crece con la nota", () => {
    const enRepaso = tarjetaRepasada([3, 3], new Date("2026-11-01T09:00:00Z"));
    const intervalos = intervalosPorNota(enRepaso, AHORA);
    const estado = {
      ...tarjetaNueva(0),
      estado: enRepaso.estado,
      estabilidad: enRepaso.estabilidad,
      dificultad: enRepaso.dificultad,
      vence: new Date(enRepaso.vence),
      ultimoRepaso: new Date(enRepaso.ultimoRepaso ?? 0),
      repeticiones: enRepaso.repeticiones,
    };
    expect(intervalos?.[3]).toBe(repasar(estado, 3, AHORA).registro.intervaloDias);
    expect(intervalos?.[1]).toBeLessThan(1);
    expect(intervalos?.[2]).toBeLessThan(intervalos?.[3] ?? 0);
    expect(intervalos?.[3]).toBeLessThan(intervalos?.[4] ?? 0);
  });

  it("si el reloj del navegador va por detrás del último repaso, cuenta desde el último repaso", () => {
    const reciente = tarjeta("b", {
      estado: "aprendiendo",
      estabilidad: 0.212,
      dificultad: 6.4,
      ultimoRepaso: new Date(AHORA.getTime() + 60_000).toISOString(),
      repeticiones: 1,
    });
    expect(intervalosPorNota(reciente, AHORA)).not.toBeNull();
  });

  it("con datos imposibles, null (los botones van sin intervalo)", () => {
    expect(intervalosPorNota(tarjeta("c", { estado: "repaso", estabilidad: 0, dificultad: 0 }), AHORA)).toBeNull();
  });
});

describe("formatearIntervalo", () => {
  it("minutos, horas, días, meses y años", () => {
    expect(formatearIntervalo(10 / 1440)).toBe("10 min");
    expect(formatearIntervalo(15 / 1440)).toBe("15 min");
    expect(formatearIntervalo(0.1 / 1440)).toBe("1 min");
    expect(formatearIntervalo(3 / 24)).toBe("3 h");
    expect(formatearIntervalo(1)).toBe("1 día");
    expect(formatearIntervalo(12)).toBe("12 días");
    expect(formatearIntervalo(29)).toBe("29 días");
    expect(formatearIntervalo(31)).toBe("1 mes");
    expect(formatearIntervalo(95)).toBe("3 meses");
    expect(formatearIntervalo(365)).toBe("1 año");
    expect(formatearIntervalo(548)).toBe("1,5 años");
  });

  it("nada para valores sin sentido", () => {
    expect(formatearIntervalo(Number.NaN)).toBe("");
    expect(formatearIntervalo(-1)).toBe("");
  });
});

describe("reducirRepaso", () => {
  const cola = [tarjeta("a"), tarjeta("b"), tarjeta("c")];
  const pasos = (estado: EstadoRepaso, ...acciones: Parameters<typeof reducirRepaso>[1][]) => acciones.reduce(reducirRepaso, estado);

  it("pregunta → respuesta → enviando → siguiente, y al final el recuento por nota", () => {
    let estado = estadoInicialRepaso(cola);
    expect(estado.fase).toBe("pregunta");
    expect(tarjetaActual(estado)?.id).toBe("a");

    estado = pasos(estado, { tipo: "mostrar" });
    expect(estado.fase).toBe("respuesta");
    estado = pasos(estado, { tipo: "enviar", nota: 3 });
    expect(estado).toMatchObject({ fase: "enviando", nota: 3 });
    estado = pasos(estado, { tipo: "repasada" });
    expect(estado).toMatchObject({ fase: "pregunta", indice: 1, nota: null });
    expect(tarjetaActual(estado)?.id).toBe("b");

    estado = pasos(estado, { tipo: "mostrar" }, { tipo: "enviar", nota: 1 }, { tipo: "repasada" });
    estado = pasos(estado, { tipo: "mostrar" }, { tipo: "enviar", nota: 3 }, { tipo: "repasada" });
    expect(estado.fase).toBe("fin");
    expect(tarjetaActual(estado)).toBeNull();
    expect(estado.recuento).toEqual({ 1: 1, 2: 0, 3: 2, 4: 0 });
    expect(repasadas(estado)).toBe(3);
  });

  it("no se contesta sin ver la respuesta, ni dos veces a la vez", () => {
    const inicial = estadoInicialRepaso(cola);
    expect(reducirRepaso(inicial, { tipo: "enviar", nota: 4 })).toBe(inicial);
    const enviando = pasos(inicial, { tipo: "mostrar" }, { tipo: "enviar", nota: 4 });
    expect(reducirRepaso(enviando, { tipo: "enviar", nota: 1 })).toBe(enviando);
    expect(reducirRepaso(enviando, { tipo: "mostrar" })).toBe(enviando);
  });

  it("un fallo de red no pierde la tarjeta: se queda con la respuesta y se reintenta (con la misma nota u otra)", () => {
    let estado = pasos(estadoInicialRepaso(cola), { tipo: "mostrar" }, { tipo: "enviar", nota: 2 }, { tipo: "fallo", mensaje: "Sin conexión" });
    expect(estado).toMatchObject({ fase: "fallo", fallo: "Sin conexión", nota: 2, indice: 0 });
    expect(tarjetaActual(estado)?.id).toBe("a");

    estado = pasos(estado, { tipo: "enviar", nota: 3 });
    expect(estado).toMatchObject({ fase: "enviando", nota: 3, fallo: null });
    estado = pasos(estado, { tipo: "repasada" });
    expect(estado.recuento).toEqual({ 1: 0, 2: 0, 3: 1, 4: 0 });
    expect(tarjetaActual(estado)?.id).toBe("b");
  });

  it("una tarjeta borrada entretanto se salta sin contarla", () => {
    const estado = pasos(estadoInicialRepaso(cola), { tipo: "mostrar" }, { tipo: "enviar", nota: 3 }, { tipo: "omitida" });
    expect(estado).toMatchObject({ indice: 1, omitidas: 1, fase: "pregunta" });
    expect(repasadas(estado)).toBe(0);
  });

  it("los resultados que llegan fuera de tiempo no cambian nada", () => {
    const pregunta = estadoInicialRepaso(cola);
    for (const accion of [{ tipo: "repasada" }, { tipo: "omitida" }, { tipo: "fallo", mensaje: "x" }] as const) {
      expect(reducirRepaso(pregunta, accion)).toBe(pregunta);
    }
  });

  it("sin tarjetas, termina en seguida; «empezar» abre otra tanda desde cero", () => {
    const vacio = estadoInicialRepaso([]);
    expect(vacio.fase).toBe("fin");
    const otra = reducirRepaso({ ...vacio, omitidas: 2 }, { tipo: "empezar", cola });
    expect(otra).toEqual(estadoInicialRepaso(cola));
  });
});

describe("accionTrasError", () => {
  it("ya repasada cuenta como hecha; 404 se salta; lo demás es un fallo con su mensaje", () => {
    expect(accionTrasError("tarjeta_ya_repasada", 409, "…")).toEqual({ tipo: "repasada" });
    expect(accionTrasError("no_encontrado", 404, "…")).toEqual({ tipo: "omitida" });
    expect(accionTrasError("sin_conexion", 0, "Sin conexión")).toEqual({ tipo: "fallo", mensaje: "Sin conexión" });
    expect(accionTrasError("error_interno", 500, "Algo ha fallado")).toEqual({ tipo: "fallo", mensaje: "Algo ha fallado" });
  });
});

describe("accionDeTecla", () => {
  const tecla = (t: string, extra: Partial<Tecla> = {}): Tecla => ({ tecla: t, modificadores: false, enCampo: false, enControl: false, ...extra });

  it("espacio o Intro muestran la respuesta", () => {
    expect(accionDeTecla("pregunta", tecla(" "))).toEqual({ tipo: "mostrar" });
    expect(accionDeTecla("pregunta", tecla("Enter"))).toEqual({ tipo: "mostrar" });
  });

  it("1–4 contestan con la respuesta a la vista o tras un fallo", () => {
    expect(accionDeTecla("respuesta", tecla("1"))).toEqual({ tipo: "nota", nota: 1 });
    expect(accionDeTecla("respuesta", tecla("4"))).toEqual({ tipo: "nota", nota: 4 });
    expect(accionDeTecla("fallo", tecla("2"))).toEqual({ tipo: "nota", nota: 2 });
    // Las notas también funcionan con el foco en un botón (no lo activarían por sí solas).
    expect(accionDeTecla("respuesta", tecla("3", { enControl: true }))).toEqual({ tipo: "nota", nota: 3 });
  });

  it("no hace nada cuando no toca", () => {
    expect(accionDeTecla("pregunta", tecla("3"))).toBeNull();
    expect(accionDeTecla("respuesta", tecla(" "))).toBeNull();
    expect(accionDeTecla("enviando", tecla("3"))).toBeNull();
    expect(accionDeTecla("fin", tecla(" "))).toBeNull();
    for (const otra of ["0", "5", "a", "12", "Escape"]) expect(accionDeTecla("respuesta", tecla(otra))).toBeNull();
  });

  it("respeta los atajos del navegador, los campos de texto y los botones con foco", () => {
    expect(accionDeTecla("respuesta", tecla("1", { modificadores: true }))).toBeNull();
    expect(accionDeTecla("respuesta", tecla("1", { enCampo: true }))).toBeNull();
    // Con el foco en un botón, espacio lo pulsa a él: no se muestra la respuesta dos veces.
    expect(accionDeTecla("pregunta", tecla(" ", { enControl: true }))).toBeNull();
  });
});
