"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { ErrorApi } from "@/cliente/api";
import { type DatosVoz, estadoInicialChat, reducirChat } from "@/cliente/chat";
import { claves, type DetalleSesion } from "@/cliente/consultas";
import { enviarMensaje } from "@/cliente/sse";
import type { Mensaje } from "@/lib/tipos";
import { useComprobarSesion } from "../Proveedores";

/**
 * El chat de una sesión: estado (reducer de `cliente/chat.ts`) y envío con la respuesta del tutor en
 * streaming. Cada turno terminado se copia a la caché de la sesión, para que al volver a la página no haya
 * que pedirla otra vez. `alResponder` se llama con cada respuesta del tutor terminada (para leerla en voz alta).
 */
export function useChat(sesionId: string, mensajesIniciales: Mensaje[], alResponder?: (mensaje: Mensaje) => void) {
  const [estado, despachar] = useReducer(reducirChat, mensajesIniciales, estadoInicialChat);
  const cliente = useQueryClient();
  const comprobarSesion = useComprobarSesion();
  const controlador = useRef<AbortController | null>(null);
  const alRespuesta = useRef(alResponder);
  useEffect(() => {
    alRespuesta.current = alResponder;
  }, [alResponder]);

  // Si la consulta trae mensajes nuevos (p. ej. al volver a cargarla), se añaden los que falten.
  useEffect(() => {
    despachar({ tipo: "cargar", mensajes: mensajesIniciales });
  }, [mensajesIniciales]);

  // Al salir de la página se corta la respuesta en curso.
  useEffect(() => () => controlador.current?.abort(), []);

  const enviar = useCallback(
    async (contenido: string, voz?: DatosVoz | null) => {
      controlador.current?.abort();
      const propio = new AbortController();
      controlador.current = propio;
      despachar({ tipo: "enviar", contenido, voz });
      try {
        for await (const evento of enviarMensaje(sesionId, contenido, propio.signal, voz)) {
          if (evento.tipo === "delta") {
            despachar({ tipo: "delta", texto: evento.texto });
          } else if (evento.tipo === "fin") {
            despachar(evento);
            cliente.setQueryData<DetalleSesion>(claves.sesion(sesionId), (anterior) =>
              anterior
                ? { ...anterior, mensajes: [...anterior.mensajes, evento.mensajeUsuario, evento.mensajeTutor] }
                : anterior,
            );
            alRespuesta.current?.(evento.mensajeTutor);
          } else {
            // El streaming empezó: la API ya había guardado el mensaje.
            despachar({ tipo: "fallo", codigo: evento.codigo, mensaje: evento.mensaje, guardado: true });
          }
        }
      } catch (error) {
        if (propio.signal.aborted) return;
        if (comprobarSesion(error)) return;
        const apiError = error instanceof ErrorApi ? error : null;
        despachar({
          tipo: "fallo",
          codigo: apiError?.codigo ?? "error_interno",
          mensaje: apiError?.mensaje ?? "No se ha podido enviar el mensaje. Inténtalo otra vez.",
          guardado: false,
        });
        // La sesión se ha cerrado mientras tanto (otra pestaña): se recarga para pasar a solo lectura.
        if (apiError?.codigo === "sesion_cerrada") void cliente.invalidateQueries({ queryKey: claves.sesion(sesionId) });
      }
    },
    [sesionId, cliente, comprobarSesion],
  );

  const descartar = useCallback(() => despachar({ tipo: "descartar" }), []);

  return { estado, enviar, descartar };
}
