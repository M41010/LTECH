import { describe, expect, it } from "vitest";
import type { Mensaje } from "@/lib/tipos";
import { estadoInicialChat, LONGITUD_MAXIMA_MENSAJE, puedeEnviar, reducirChat, type AccionChat, type EstadoChat } from "./chat";

const mensaje = (orden: number, rol: Mensaje["rol"], contenido = `m${orden}`): Mensaje => ({
  id: `id${orden}`,
  orden,
  rol,
  contenido,
  creadoEn: "2026-12-02T10:00:00.000Z",
});

const aplicar = (estado: EstadoChat, ...acciones: AccionChat[]) => acciones.reduce(reducirChat, estado);

describe("reducirChat", () => {
  it("recuerda si el pendiente se dictó por voz (para reenviarlo igual) y lo olvida al terminar o descartar", () => {
    const voz = { palabrasDudosas: [{ palabra: "coffee", confianza: 0.3 }] };
    const enviado = aplicar(estadoInicialChat([mensaje(1, "tutor")]), { tipo: "enviar", contenido: "a coffee", voz });
    expect(enviado.pendienteVoz).toEqual(voz);
    const fallido = aplicar(enviado, { tipo: "fallo", codigo: "ia_no_disponible", mensaje: "x", guardado: true });
    expect(fallido.pendienteVoz).toEqual(voz);
    // Si escribe otra cosa, el anterior queda en la conversación como dictado.
    const otro = aplicar(fallido, { tipo: "enviar", contenido: "otra cosa" });
    expect(otro.mensajes.at(-1)).toMatchObject({ contenido: "a coffee", origen: "voz" });
    expect(otro.pendienteVoz).toBeNull();
    expect(aplicar(enviado, { tipo: "descartar" }).pendienteVoz).toBeNull();
    expect(aplicar(enviado, { tipo: "fin", mensajeUsuario: mensaje(2, "usuario"), mensajeTutor: mensaje(3, "tutor") }).pendienteVoz).toBeNull();
  });

  it("empieza con los mensajes ordenados", () => {
    const estado = estadoInicialChat([mensaje(2, "usuario"), mensaje(1, "tutor")]);
    expect(estado.mensajes.map((m) => m.orden)).toEqual([1, 2]);
    expect(estado.fase).toBe("lista");
  });

  it("un turno completo: pendiente, trozos y fin con los mensajes guardados", () => {
    let estado = aplicar(estadoInicialChat([mensaje(1, "tutor")]), { tipo: "enviar", contenido: "Hi!" });
    expect(estado).toMatchObject({ fase: "esperando", pendiente: "Hi!", respuesta: "" });

    estado = aplicar(estado, { tipo: "delta", texto: "Hello, " }, { tipo: "delta", texto: "how are you?" });
    expect(estado).toMatchObject({ fase: "escribiendo", respuesta: "Hello, how are you?" });

    estado = aplicar(estado, {
      tipo: "fin",
      mensajeUsuario: mensaje(2, "usuario", "Hi!"),
      mensajeTutor: mensaje(3, "tutor", "Hello, how are you?"),
    });
    expect(estado).toMatchObject({ fase: "lista", pendiente: null, respuesta: "", fallo: null });
    expect(estado.mensajes.map((m) => m.contenido)).toEqual(["m1", "Hi!", "Hello, how are you?"]);
  });

  it("no admite otro envío mientras el tutor responde", () => {
    const estado = aplicar(estadoInicialChat(), { tipo: "enviar", contenido: "uno" });
    expect(reducirChat(estado, { tipo: "enviar", contenido: "dos" })).toBe(estado);
    expect(puedeEnviar(estado, "dos")).toBe(false);
  });

  it("un error del streaming descarta lo escrito a medias y deja reenviar", () => {
    const estado = aplicar(
      estadoInicialChat(),
      { tipo: "enviar", contenido: "Hi!" },
      { tipo: "delta", texto: "Hel" },
      { tipo: "fallo", codigo: "ia_no_disponible", mensaje: "El tutor no está disponible.", guardado: true },
    );
    expect(estado).toMatchObject({
      fase: "fallo",
      pendiente: "Hi!",
      respuesta: "",
      fallo: { codigo: "ia_no_disponible", mensaje: "El tutor no está disponible.", guardado: true },
    });
    expect(puedeEnviar(estado, "Hi!")).toBe(true);

    // Reenviar el mismo texto: vuelve a esperar, sin duplicar el mensaje.
    const reenvio = reducirChat(estado, { tipo: "enviar", contenido: "Hi!" });
    expect(reenvio).toMatchObject({ fase: "esperando", pendiente: "Hi!", fallo: null });
    expect(reenvio.mensajes).toHaveLength(0);
  });

  it("si se escribe otra cosa tras un fallo guardado, el anterior se queda sin respuesta en la conversación", () => {
    const estado = aplicar(
      estadoInicialChat([mensaje(1, "tutor")]),
      { tipo: "enviar", contenido: "Primero" },
      { tipo: "fallo", codigo: "ia_no_disponible", mensaje: "x", guardado: true },
      { tipo: "enviar", contenido: "Segundo" },
    );
    expect(estado.mensajes.map((m) => [m.rol, m.contenido])).toEqual([
      ["tutor", "m1"],
      ["usuario", "Primero"],
    ]);
    expect(estado.pendiente).toBe("Segundo");
  });

  it("descartar un envío no guardado lo quita de la conversación", () => {
    const estado = aplicar(
      estadoInicialChat(),
      { tipo: "enviar", contenido: "Hola" },
      { tipo: "fallo", codigo: "sin_conexion", mensaje: "Sin conexión.", guardado: false },
      { tipo: "descartar" },
    );
    expect(estado).toMatchObject({ fase: "lista", pendiente: null, fallo: null });
  });

  it("ignora trozos que llegan fuera de un turno", () => {
    const estado = estadoInicialChat();
    expect(reducirChat(estado, { tipo: "delta", texto: "x" })).toBe(estado);
  });

  it("cargar añade los que faltan sin duplicar", () => {
    const estado = aplicar(estadoInicialChat([mensaje(1, "tutor")]), {
      tipo: "cargar",
      mensajes: [mensaje(1, "tutor"), mensaje(2, "usuario")],
    });
    expect(estado.mensajes.map((m) => m.id)).toEqual(["id1", "id2"]);
  });
});

describe("puedeEnviar", () => {
  it("ni vacío ni solo espacios ni por encima del límite", () => {
    const estado = estadoInicialChat();
    expect(puedeEnviar(estado, "")).toBe(false);
    expect(puedeEnviar(estado, "  \n ")).toBe(false);
    expect(puedeEnviar(estado, "a".repeat(LONGITUD_MAXIMA_MENSAJE))).toBe(true);
    expect(puedeEnviar(estado, "a".repeat(LONGITUD_MAXIMA_MENSAJE + 1))).toBe(false);
  });
});
