import { describe, expect, it } from "vitest";
import type { DiaActividad, PuntoNivel } from "@/lib/progreso";
import type { Niveles } from "@/lib/tipos";
import {
  desdeDePeriodo,
  diaSemana,
  escalaLineal,
  etiquetasMeses,
  hoyEnZona,
  indiceMasCercano,
  indicesRepartidos,
  marcasEje,
  minutosLegibles,
  nivelCalor,
  porcentaje,
  resumenActividad,
  semanasCalendario,
  seriesConNivel,
  sumarDias,
  textoRacha,
  textoRachaCorto,
  diaRelativo,
  tramosEscalon,
} from "./progreso";

const diasDesde = (inicio: string, n: number, datos: (i: number) => Partial<DiaActividad> = () => ({})): DiaActividad[] =>
  Array.from({ length: n }, (_, i) => ({ dia: sumarDias(inicio, i), sesiones: 0, minutos: 0, ...datos(i) }));

const niveles = (parcial: Partial<Niveles>): Niveles => ({
  comprension_oral: null,
  expresion_oral: null,
  lectura: null,
  escritura: null,
  gramatica: null,
  vocabulario: null,
  ...parcial,
});

describe("fechas", () => {
  it("suma días cruzando meses y años, y el lunes es el día 0", () => {
    expect(sumarDias("2026-12-30", 3)).toBe("2027-01-02");
    expect(sumarDias("2026-03-01", -1)).toBe("2026-02-28");
    expect(diaSemana("2026-11-30")).toBe(0); // lunes
    expect(diaSemana("2026-12-06")).toBe(6); // domingo
  });

  it("hoy en una zona: el mismo instante puede ser otro día", () => {
    const instante = new Date("2026-12-02T03:30:00Z");
    expect(hoyEnZona("Europe/Dublin", instante)).toBe("2026-12-02");
    expect(hoyEnZona("America/New_York", instante)).toBe("2026-12-01");
    expect(hoyEnZona("Zona/Inventada", instante)).toBe("2026-12-02");
  });

  it("periodos: meses de calendario hacia atrás, recortando el día en meses cortos", () => {
    expect(desdeDePeriodo("3m", "2026-12-02")).toBe("2026-09-02");
    expect(desdeDePeriodo("6m", "2026-08-31")).toBe("2026-02-28");
    expect(desdeDePeriodo("1a", "2026-12-02")).toBe("2025-12-02");
    expect(desdeDePeriodo("todo", "2026-12-02")).toBeNull();
  });
});

describe("calendario de actividad", () => {
  it("nivel de color: 0 sin sesiones; con sesión, por minutos (15, 30, 60)", () => {
    expect(nivelCalor({ sesiones: 0, minutos: 0 })).toBe(0);
    expect(nivelCalor({ sesiones: 1, minutos: 0 })).toBe(1);
    expect(nivelCalor({ sesiones: 1, minutos: 14 })).toBe(1);
    expect(nivelCalor({ sesiones: 1, minutos: 15 })).toBe(2);
    expect(nivelCalor({ sesiones: 2, minutos: 30 })).toBe(3);
    expect(nivelCalor({ sesiones: 3, minutos: 95 })).toBe(4);
  });

  it("90 días en semanas de lunes a domingo, con huecos al principio y al final", () => {
    // Del jueves 4 de septiembre al miércoles 2 de diciembre de 2026.
    const dias = diasDesde("2026-09-04", 90);
    expect(dias.at(-1)?.dia).toBe("2026-12-02");
    const semanas = semanasCalendario(dias);
    expect(semanas.every((s) => s.length === 7)).toBe(true);
    expect(semanas[0]?.slice(0, 4)).toEqual([null, null, null, null]);
    expect(semanas[0]?.[4]?.dia).toBe("2026-09-04");
    expect(semanas.at(-1)?.[2]?.dia).toBe("2026-12-02");
    expect(semanas.at(-1)?.slice(3)).toEqual([null, null, null, null]);
    expect(semanas.flat().filter(Boolean)).toHaveLength(90);
    expect(semanasCalendario([])).toEqual([]);
  });

  it("etiquetas de mes en la semana del día 1, sin pisarse", () => {
    const semanas = semanasCalendario(diasDesde("2026-09-04", 90));
    const etiquetas = etiquetasMeses(semanas);
    expect(etiquetas.map((e) => e.mes)).toEqual(["sept", "oct", "nov", "dic"]);
    expect(etiquetas[0]?.columna).toBe(0);
    // Si el mes siguiente empieza en la segunda columna, la primera cede su etiqueta.
    const justo = etiquetasMeses(semanasCalendario(diasDesde("2026-09-24", 30)));
    expect(justo[0]).toEqual({ columna: 1, mes: "oct" });
  });

  it("resumen en texto", () => {
    const dias = diasDesde("2026-09-04", 90, (i) => (i === 89 ? { sesiones: 1, minutos: 40 } : i === 80 ? { sesiones: 2, minutos: 75 } : {}));
    expect(resumenActividad(dias)).toBe(
      "2 días con sesión de los últimos 90, 1 h 55 min en total. El día más largo: lunes, 23 de noviembre, 1 h 15 min.",
    );
    expect(resumenActividad(diasDesde("2026-09-04", 90))).toBe("Ninguna sesión en los últimos 90 días.");
  });
});

describe("escalas y ejes", () => {
  it("escala lineal, también invertida y con dominio de ancho cero", () => {
    const y = escalaLineal([0, 10], [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(5)).toBe(100);
    expect(y(10)).toBe(0);
    expect(escalaLineal([3, 3], [10, 50])(3)).toBe(10);
  });

  it("marcas redondas y enteras", () => {
    expect(marcasEje(0)).toEqual([0, 1]);
    expect(marcasEje(3)).toEqual([0, 1, 2, 3]);
    expect(marcasEje(7)).toEqual([0, 2, 4, 6, 8]);
    expect(marcasEje(23)).toEqual([0, 10, 20, 30]);
    expect(marcasEje(140)).toEqual([0, 50, 100, 150]);
  });

  it("índices repartidos y el más cercano", () => {
    expect(indicesRepartidos(3, 5)).toEqual([0, 1, 2]);
    expect(indicesRepartidos(90, 4)).toEqual([0, 30, 59, 89]);
    expect(indicesRepartidos(0, 4)).toEqual([]);
    expect(indiceMasCercano([0, 10, 20, 30], 14)).toBe(1);
    expect(indiceMasCercano([0, 10, 20, 30], 26)).toBe(3);
  });
});

describe("escalón de niveles", () => {
  const puntos: PuntoNivel[] = [
    { fecha: "2026-06-01T10:00:00Z", tipo: "inicial", niveles: niveles({ lectura: "A2", escritura: "A2" }), global: "A2" },
    { fecha: "2026-09-01T10:00:00Z", tipo: "reevaluacion", niveles: niveles({ lectura: "B1" }), global: "B1" },
    { fecha: "2026-11-01T10:00:00Z", tipo: "reevaluacion", niveles: niveles({ lectura: "B2", escritura: "B1" }), global: "B1" },
  ];
  const ms = (iso: string) => Date.parse(iso);

  it("cada nivel dura hasta la siguiente evaluación; la última, hasta el final", () => {
    const fin = ms("2026-12-02T00:00:00Z");
    const tramos = tramosEscalon(puntos, "lectura", ms("2026-01-01T00:00:00Z"), fin);
    expect(tramos.map((t) => t.indice)).toEqual([1, 2, 3]);
    expect(tramos[0]?.hasta).toBe(ms("2026-09-01T10:00:00Z"));
    expect(tramos[2]?.hasta).toBe(fin);
  });

  it("una evaluación que no mide la destreza no corta el tramo", () => {
    const tramos = tramosEscalon(puntos, "escritura", 0, ms("2026-12-02T00:00:00Z"));
    expect(tramos.map((t) => [t.indice, t.hasta])).toEqual([
      [1, ms("2026-11-01T10:00:00Z")],
      [2, ms("2026-12-02T00:00:00Z")],
    ]);
  });

  it("la evaluación anterior al periodo empieza en el borde", () => {
    const inicio = ms("2026-08-01T00:00:00Z");
    const tramos = tramosEscalon(puntos, "global", inicio, ms("2026-12-02T00:00:00Z"));
    expect(tramos[0]?.desde).toBe(inicio);
  });

  it("solo las series con algún nivel", () => {
    expect(seriesConNivel(puntos, ["comprension_oral", "lectura", "escritura", "gramatica"])).toEqual(["global", "lectura", "escritura"]);
    expect(seriesConNivel([], ["lectura"])).toEqual([]);
  });
});

describe("textos", () => {
  it("racha", () => {
    expect(textoRacha({ actual: 0, maxima: 0, hoy: false, ultimoDia: null })).toBe("Aún no tienes racha.");
    expect(textoRacha({ actual: 0, maxima: 4, hoy: false, ultimoDia: "2026-11-01" })).toMatch(/Sin racha/);
    expect(textoRacha({ actual: 3, maxima: 4, hoy: true, ultimoDia: "2026-12-02" })).toBe("3 días seguidos, hoy incluido.");
    expect(textoRacha({ actual: 1, maxima: 4, hoy: true, ultimoDia: "2026-12-02" })).toBe("Hoy ya has hecho tu sesión.");
    expect(textoRacha({ actual: 1, maxima: 4, hoy: false, ultimoDia: "2026-12-01" })).toBe("Ayer hiciste sesión: haz hoy otra para seguir la racha.");
    expect(textoRacha({ actual: 5, maxima: 5, hoy: false, ultimoDia: "2026-12-01" })).toBe(
      "5 días seguidos hasta ayer. Haz hoy una sesión para no perderla.",
    );
  });

  it("racha en una línea", () => {
    expect(textoRachaCorto({ actual: 0, maxima: 2, hoy: false, ultimoDia: null })).toBe("Sin racha");
    expect(textoRachaCorto({ actual: 3, maxima: 3, hoy: true, ultimoDia: "2026-12-02" })).toBe("Racha: 3 días");
    expect(textoRachaCorto({ actual: 1, maxima: 3, hoy: false, ultimoDia: "2026-12-01" })).toBe("Racha: 1 día (haz hoy tu sesión)");
  });

  it("día relativo", () => {
    expect(diaRelativo("2026-12-02", "2026-12-02")).toBe("hoy");
    expect(diaRelativo("2026-12-01", "2026-12-02")).toBe("ayer");
    expect(diaRelativo("2026-11-28", "2026-12-02")).toBe("28 nov");
  });

  it("porcentaje y minutos", () => {
    expect(porcentaje(0.75)).toBe("75 %");
    expect(porcentaje(null)).toBe("—");
    expect(minutosLegibles(0)).toBe("0 min");
    expect(minutosLegibles(60)).toBe("1 h");
    expect(minutosLegibles(135)).toBe("2 h 15 min");
  });
});
