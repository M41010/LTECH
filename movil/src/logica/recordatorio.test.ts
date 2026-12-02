import { describe, expect, it } from "vitest";
import {
  contenidoRecordatorio,
  estadoPermiso,
  LONGITUD_MAXIMA_CUERPO,
  leerAjustesRecordatorio,
  moverHora,
  planRecordatorio,
  RECORDATORIO_POR_DEFECTO,
  tareaMasReciente,
  textoHora,
} from "./recordatorio";

describe("recordatorio diario", () => {
  it("por defecto, desactivado a las 19:00; los ajustes raros vuelven al defecto", () => {
    expect(leerAjustesRecordatorio(null)).toEqual({ activo: false, hora: 19, minuto: 0 });
    expect(leerAjustesRecordatorio("{roto")).toEqual(RECORDATORIO_POR_DEFECTO);
    expect(leerAjustesRecordatorio('{"activo":true,"hora":25,"minuto":7.5}')).toEqual({ activo: true, hora: 19, minuto: 0 });
    expect(leerAjustesRecordatorio('{"activo":"sí","hora":8,"minuto":30}')).toEqual({ activo: false, hora: 8, minuto: 30 });
  });

  it("la hora se escribe con dos cifras y se mueve dando la vuelta al día", () => {
    expect(textoHora(7, 5)).toBe("07:05");
    const base = { activo: true, hora: 23, minuto: 45 };
    expect(moverHora(base, 15)).toEqual({ activo: true, hora: 0, minuto: 0 });
    expect(moverHora({ ...base, hora: 0, minuto: 0 }, -15)).toMatchObject({ hora: 23, minuto: 45 });
    expect(moverHora({ ...base, hora: 19, minuto: 0 }, 90)).toMatchObject({ hora: 20, minuto: 30 });
  });

  it("elige la tarea de la sesión terminada más reciente", () => {
    expect(tareaMasReciente([])).toBeNull();
    const reciente = tareaMasReciente([
      { tareaManana: "Vieja", finalizadaEn: "2026-11-30T20:00:00Z" },
      null,
      { tareaManana: "   ", finalizadaEn: "2026-12-02T09:00:00Z" },
      { tareaManana: "Nueva", finalizadaEn: "2026-12-01T20:00:00Z" },
      { tareaManana: "Sin fecha", finalizadaEn: null },
    ]);
    expect(reciente?.tarea).toBe("Nueva");
  });

  it("el texto usa la tarea si es de ayer o de hoy; si no, uno genérico", () => {
    const ahora = new Date(2026, 11, 2, 10, 0);
    const ayer = { tarea: "Describe tu **rutina** de la mañana en pasado.", fecha: new Date(2026, 11, 1, 21, 0) };
    expect(contenidoRecordatorio(ayer, ahora).cuerpo).toBe("Tarea: Describe tu rutina de la mañana en pasado.");
    const vieja = { tarea: "Algo", fecha: new Date(2026, 10, 28, 21, 0) };
    expect(contenidoRecordatorio(vieja, ahora).cuerpo).not.toContain("Algo");
    expect(contenidoRecordatorio(null, ahora).cuerpo).toContain("racha");
  });

  it("recorta una tarea larga por una palabra, con puntos suspensivos", () => {
    const ahora = new Date(2026, 11, 2, 10, 0);
    const larga = { tarea: "palabra ".repeat(60), fecha: ahora };
    const cuerpo = contenidoRecordatorio(larga, ahora).cuerpo;
    expect(cuerpo.length).toBeLessThanOrEqual(LONGITUD_MAXIMA_CUERPO);
    expect(cuerpo.endsWith("palabra…")).toBe(true);
  });

  it("el plan solo existe si está activo, con su hora", () => {
    const contenido = { titulo: "t", cuerpo: "c" };
    expect(planRecordatorio({ activo: false, hora: 19, minuto: 0 }, contenido)).toBeNull();
    expect(planRecordatorio({ activo: true, hora: 8, minuto: 30 }, contenido)).toEqual({ titulo: "t", cuerpo: "c", hora: 8, minuto: 30 });
  });

  it("traduce el permiso del sistema", () => {
    expect(estadoPermiso({ granted: true, canAskAgain: true })).toBe("concedido");
    expect(estadoPermiso({ granted: false, canAskAgain: true, iosEstado: "provisional" })).toBe("concedido");
    expect(estadoPermiso({ granted: false, canAskAgain: true })).toBe("preguntar");
    expect(estadoPermiso({ granted: false, canAskAgain: false })).toBe("denegado");
  });
});
