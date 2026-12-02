/**
 * Utilidades de los routers con recursos del usuario.
 */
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
