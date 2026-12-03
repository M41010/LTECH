import type { Mensaje } from "@nucleo/tipos";
import { describe, expect, it } from "vitest";
import { estadoInicialChat, LONGITUD_MAXIMA_MENSAJE, puedeEnviar, puedeTerminar, reducirChat } from "./chat";

const m = (orden: number, rol: Mensaje["rol"], contenido: string): Mensaje => ({ id: `m${orden}`, orden, rol, contenido, creadoEn: "2026-12-02T10:00:00Z" });
const SALUDO = m(1, "tutor", "Hi! How was your day?");

describe("chat de la app", () => {
  it("un turno completo: pendiente → trozos → fin con los mensajes guardados", () => {
    let estado = estadoInicialChat([SALUDO]);
    estado = reducirChat(estado, { tipo: "enviar", contenido: "Good" });
    expect(estado).toMatchObject({ fase: "esperando", pendiente: "Good" });
    estado = reducirChat(estado, { tipo: "delta", texto: "Gre" });
    estado = reducirChat(estado, { tipo: "delta", texto: "at!" });
    expect(estado).toMatchObject({ fase: "escribiendo", respuesta: "Great!" });
    estado = reducirChat(estado, { tipo: "fin", mensajeUsuario: m(2, "usuario", "Good"), mensajeTutor: m(3, "tutor", "Great!") });
    expect(estado).toMatchObject({ fase: "lista", pendiente: null, respuesta: "" });
    expect(estado.mensajes.map((x) => x.orden)).toEqual([1, 2, 3]);
  });

  it("un fallo durante la respuesta deja el mensaje para reenviar, y reenviar lo mismo no lo duplica", () => {
    let estado = reducirChat(estadoInicialChat([SALUDO]), { tipo: "enviar", contenido: "Good" });
    estado = reducirChat(estado, { tipo: "delta", texto: "a medias" });
    estado = reducirChat(estado, { tipo: "fallo", mensaje: "Se ha cortado.", codigo: "conexion_cortada", guardado: true });
    expect(estado).toMatchObject({ fase: "fallo", respuesta: "", pendiente: "Good", fallo: { guardado: true } });
    expect(puedeEnviar(estado, "Good")).toBe(true);
    estado = reducirChat(estado, { tipo: "enviar", contenido: "Good" });
    expect(estado.mensajes).toHaveLength(1);
    expect(estado.pendiente).toBe("Good");
  });

  it("si tras un fallo guardado se escribe otra cosa, el anterior queda en la conversación sin respuesta", () => {
    let estado = reducirChat(estadoInicialChat([SALUDO]), { tipo: "enviar", contenido: "Primero" });
    estado = reducirChat(estado, { tipo: "fallo", mensaje: "x", codigo: "ia_no_disponible", guardado: true });
    estado = reducirChat(estado, { tipo: "enviar", contenido: "Segundo" });
    expect(estado.mensajes.map((x) => x.contenido)).toEqual([SALUDO.contenido, "Primero"]);
    expect(estado.pendiente).toBe("Segundo");
  });

  it("descartar recupera el texto no guardado; no se envía mientras el tutor responde", () => {
    let estado = reducirChat(estadoInicialChat(), { tipo: "enviar", contenido: "Hola" });
    expect(reducirChat(estado, { tipo: "enviar", contenido: "Otra" })).toBe(estado);
    estado = reducirChat(estado, { tipo: "fallo", mensaje: "Sin conexión", codigo: "sin_conexion", guardado: false });
    estado = reducirChat(estado, { tipo: "descartar" });
    expect(estado).toMatchObject({ fase: "lista", pendiente: null, fallo: null });
  });

  it("los trozos o fallos que llegan tarde (tras terminar el turno) no cambian nada", () => {
    const estado = estadoInicialChat([SALUDO]);
    expect(reducirChat(estado, { tipo: "delta", texto: "x" })).toBe(estado);
    expect(reducirChat(estado, { tipo: "fallo", mensaje: "x", codigo: "x", guardado: true })).toBe(estado);
  });

  it("límites de envío y cuándo se puede terminar", () => {
    const estado = estadoInicialChat([SALUDO]);
    expect(puedeEnviar(estado, "   ")).toBe(false);
    expect(puedeEnviar(estado, "a".repeat(LONGITUD_MAXIMA_MENSAJE + 1))).toBe(false);
    expect(puedeTerminar(estado)).toBe(false);
    expect(puedeTerminar(estadoInicialChat([SALUDO, m(2, "usuario", "Hi")]))).toBe(true);
  });

  it("un mensaje dictado recuerda sus datos de voz hasta que llega guardado (para reenviarlo igual)", () => {
    const voz = { palabrasDudosas: [{ palabra: "coffee", confianza: 0.3 }] };
    let estado = reducirChat(estadoInicialChat([SALUDO]), { tipo: "enviar", contenido: "A coffee", voz });
    expect(estado.pendienteVoz).toEqual(voz);
    estado = reducirChat(estado, { tipo: "fallo", mensaje: "Se ha cortado.", codigo: "conexion_cortada", guardado: true });
    expect(estado.pendienteVoz).toEqual(voz);
    // Si se escribe otra cosa, el dictado anterior queda en la conversación como mensaje por voz.
    estado = reducirChat(estado, { tipo: "enviar", contenido: "Tea" });
    expect(estado.mensajes.at(-1)).toMatchObject({ contenido: "A coffee", origen: "voz" });
    expect(estado.pendienteVoz).toBeNull();
    estado = reducirChat(estado, { tipo: "descartar" });
    expect(estado.pendienteVoz).toBeNull();
  });
});
