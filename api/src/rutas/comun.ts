/**
 * Utilidades de los routers con recursos del usuario.
 */
import type { Response } from "express";
import { z } from "zod";
import type { ErrorApi } from "../errores.js";

const uuid = z.uuid();

/**
 * El `:id` de la ruta si es un UUID; si no, el 404 del recurso (un id mal formado es un recurso que no existe,
 * y así PostgreSQL no recibe un valor que no puede convertir).
 */
export function idDeRuta(valor: unknown, noEncontrado: () => ErrorApi): string {
  const resultado = uuid.safeParse(valor);
  if (!resultado.success) throw noEncontrado();
  return resultado.data;
}

/**
 * Señal que se cancela si el cliente cierra la conexión antes de recibir la respuesta: se pasa a la IA para no
 * seguir pagando una respuesta que nadie va a leer.
 */
export function señalDeCierre(res: Response): AbortSignal {
  const cancelar = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) cancelar.abort();
  });
  return cancelar.signal;
}
