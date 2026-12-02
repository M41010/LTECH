/**
 * Opciones de `crear-invitacion` (ver ese archivo): lógica pura, probada sin base de datos.
 */
import { parseArgs } from "node:util";
import { z } from "zod";
import { DIAS_INVITACION_MAXIMOS, DIAS_INVITACION_POR_DEFECTO } from "../servicios/invitaciones.js";

export const AYUDA = `Crea una invitación para registrarse en LTECH (ADR 0016).

Opciones:
  --correo <correo>   Solo vale para ese correo (sin él, para cualquiera).
  --dias <n>          Días que vale, de 1 a ${DIAS_INVITACION_MAXIMOS} (por defecto ${DIAS_INVITACION_POR_DEFECTO}).
  --url <origen>      Dirección de la web para el enlace (por defecto, el primer ORIGENES_PERMITIDOS).
  --ayuda             Esta ayuda.`;

/** Lo que se ha pedido por la línea de órdenes, ya validado. Lanza un Error con el mensaje si algo no vale. */
export function leerOpciones(argumentos: readonly string[], entorno: NodeJS.ProcessEnv): { correo: string | null; dias: number; url: string } | { ayuda: true } {
  const { values } = parseArgs({
    args: [...argumentos],
    options: { correo: { type: "string" }, dias: { type: "string" }, url: { type: "string" }, ayuda: { type: "boolean" } },
    strict: true,
  });
  if (values.ayuda) return { ayuda: true };
  const correo = values.correo === undefined ? null : z.email().safeParse(values.correo.trim().toLowerCase());
  if (correo && !correo.success) throw new Error(`«${values.correo}» no es un correo válido.`);
  const dias = values.dias === undefined ? DIAS_INVITACION_POR_DEFECTO : Number(values.dias);
  if (!Number.isInteger(dias) || dias < 1 || dias > DIAS_INVITACION_MAXIMOS) {
    throw new Error(`--dias debe ser un número entero de 1 a ${DIAS_INVITACION_MAXIMOS}.`);
  }
  const url = (values.url ?? entorno.ORIGENES_PERMITIDOS?.split(",")[0] ?? "http://localhost:3300").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+$/.test(url)) throw new Error(`«${url}» no es un origen (esquema://servidor[:puerto]).`);
  return { correo: correo ? correo.data : null, dias, url };
}
