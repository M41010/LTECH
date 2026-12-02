/**
 * Errores de un formulario a partir del error de la API: los de `datos_invalidos.campos` van junto a su
 * campo; el resto (credenciales, registro cerrado, sin conexión…) arriba, como error general.
 */
import { ErrorApi } from "./api";

export interface ErroresFormulario<C extends string> {
  campos: Partial<Record<C, string>>;
  general: string | null;
  /** Con 429: segundos que hay que esperar. */
  esperar: number | null;
}

export function erroresDeFormulario<C extends string>(
  error: unknown,
  camposDelFormulario: readonly C[],
): ErroresFormulario<C> {
  if (!(error instanceof ErrorApi)) {
    return { campos: {}, general: "Ha fallado algo inesperado. Inténtalo otra vez.", esperar: null };
  }
  const campos: Partial<Record<C, string>> = {};
  const sueltos: string[] = [];
  for (const [campo, mensaje] of Object.entries(error.campos ?? {})) {
    if ((camposDelFormulario as readonly string[]).includes(campo)) campos[campo as C] = mensaje;
    else sueltos.push(mensaje);
  }
  // Si todos los fallos tienen su campo, arriba basta con el resumen de la API; si alguno no, se enseña.
  const general = Object.keys(campos).length > 0 && sueltos.length === 0 ? null : [error.mensaje, ...sueltos].join(" ");
  const esperar = error.estado === 429 ? (error.reintentarEnSegundos ?? 60) : null;
  return { campos, general, esperar };
}

/** Como la API: sin tildes ni formas de compatibilidad, en minúsculas. */
function normalizar(texto: string): string {
  return texto.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** Partes de la cuenta que no pueden ir en la contraseña (como la API: palabras de 4 letras o más). */
function trozosPersonales(correo: string, nombre: string): string[] {
  const email = normalizar(correo);
  const local = email.split("@")[0] ?? "";
  const palabras = [email, local, ...local.split(/[^\p{L}\p{N}]+/u), ...normalizar(nombre).split(/[^\p{L}\p{N}]+/u)];
  return [...new Set(palabras.filter((p) => p.length >= 4))];
}

export const LONGITUD_MINIMA_CONTRASENA = 12;

export interface ComprobacionContrasena {
  longitud: boolean;
  sinDatosPersonales: boolean;
}

/**
 * Lo que la web puede comprobar de la política mientras se escribe. Que no esté entre las filtradas solo
 * lo sabe la API: se explica antes y, si falla, su mensaje sale junto al campo.
 */
export function comprobarContrasena(contrasena: string, cuenta: { correo: string; nombre: string }): ComprobacionContrasena {
  const normalizada = normalizar(contrasena);
  const compacta = normalizada.replace(/[^\p{L}\p{N}]+/gu, "");
  const personales = trozosPersonales(cuenta.correo, cuenta.nombre);
  return {
    longitud: contrasena.length >= LONGITUD_MINIMA_CONTRASENA,
    sinDatosPersonales:
      contrasena.length === 0 ||
      !personales.some((t) => normalizada.includes(t) || compacta.includes(t.replace(/[^\p{L}\p{N}]+/gu, ""))),
  };
}
