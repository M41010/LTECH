/**
 * Errores de la API con la forma de `docs/API.md`: `{ error: { codigo, mensaje, campos? } }`. Un manejador
 * lanza un `ErrorApi` y el manejador de errores de `app.ts` lo convierte en la respuesta.
 */
import type { z } from "zod";

export class ErrorApi extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
    readonly campos?: Record<string, string>,
    readonly cabeceras?: Record<string, string>,
  ) {
    super(mensaje);
    this.name = "ErrorApi";
  }
}

export type CuerpoError = { error: { codigo: string; mensaje: string; campos?: Record<string, string> } };

export function cuerpoError(codigo: string, mensaje: string, campos?: Record<string, string>): CuerpoError {
  return { error: campos ? { codigo, mensaje, campos } : { codigo, mensaje } };
}

/** Un mensaje por campo (el primero), con la ruta unida por puntos: `{ correo: "…", "objetivos.0": "…" }`. */
export function camposDeZod(error: z.ZodError): Record<string, string> {
  const campos: Record<string, string> = {};
  for (const issue of error.issues) {
    const campo = issue.path.map(String).join(".") || "cuerpo";
    campos[campo] ??= issue.message;
  }
  return campos;
}

export const errorDatosInvalidos = (campos: Record<string, string>) =>
  new ErrorApi(400, "datos_invalidos", "Hay datos que no son válidos. Revisa los campos marcados.", campos);

/** Valida con zod y, si falla, lanza `400 datos_invalidos` con un mensaje por campo. */
export function validar<T extends z.ZodType>(esquema: T, datos: unknown): z.infer<T> {
  const resultado = esquema.safeParse(datos);
  if (!resultado.success) throw errorDatosInvalidos(camposDeZod(resultado.error));
  return resultado.data;
}
