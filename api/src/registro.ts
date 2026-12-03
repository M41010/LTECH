/**
 * Registros de la API: una línea JSON por evento en la salida estándar, que Docker guarda y rota (ver
 * `logging` en compose.yaml).
 *
 * Nunca llevan cuerpos de petición, cookies, tokens, contraseñas ni texto de una sesión. Las peticiones, solo
 * método, ruta sin query, estado, duración y código de error. El correo, si hace falta, va como huella.
 */
import { createHmac } from "node:crypto";
import { derivarClave } from "./cifrado.js";

type Valor = string | number | boolean | null | undefined;

export type EventoSeguridad =
  | "acceso_correcto"
  | "acceso_fallido"
  | "acceso_bloqueado"
  | "cuenta_creada"
  | "registro_rechazado"
  | "origen_rechazado"
  | "autenticacion_ambigua"
  | "sesiones_cerradas"
  // Varios usuarios (ADR 0016)
  | "acceso_admin_denegado"
  | "invitacion_creada"
  | "invitacion_revocada"
  | "contrasena_cambiada"
  | "contrasena_actual_fallida"
  | "cuenta_bloqueada_temporalmente"
  | "datos_exportados"
  | "cuenta_borrada";

/** Etiqueta HKDF de la clave de las huellas: derivada de CLAVE_CIFRADO, distinta de la de cifrado. */
export const ETIQUETA_HUELLA_CORREO = "huella-correo/v1";

/**
 * Huella corta del correo: identifica la cuenta en el registro sin escribir el correo. Es un HMAC-SHA-256 con una
 * clave derivada de `CLAVE_CIFRADO` (HKDF): sin la clave, quien lea los registros no puede comprobar si una huella
 * es de un correo que conoce (con un SHA-256 sin clave bastaría con calcularlo).
 */
export function huellaCorreo(correo: string): string {
  return createHmac("sha256", derivarClave(ETIQUETA_HUELLA_CORREO)).update(correo.trim().toLowerCase()).digest("hex").slice(0, 16);
}

// Lo que nunca debe acabar en el registro, aunque alguien lo pase por descuido.
const PROHIBIDO = /contrase|password|token|cookie|secret|clave|authorization|correo|email|cuerpo|contenido/i;

// \r, \n y los separadores de línea y de párrafo de Unicode (U+2028, U+2029).
const SALTOS_DE_LINEA = new RegExp("[\\r\\n\\u2028\\u2029]", "g");

function limpiar(datos: Record<string, Valor>): Record<string, Valor> {
  const limpio: Record<string, Valor> = {};
  for (const [clave, valor] of Object.entries(datos)) {
    if (valor === undefined || valor === "" || PROHIBIDO.test(clave)) continue;
    // Sin saltos de línea: nadie puede inventarse otra línea del registro.
    limpio[clave] = typeof valor === "string" ? valor.replace(SALTOS_DE_LINEA, " ").slice(0, 200) : valor;
  }
  return limpio;
}

export function lineaRegistro(tipo: string, datos: Record<string, Valor> = {}): string {
  return JSON.stringify({ t: new Date().toISOString(), tipo, ...limpiar(datos) });
}

/** Se puede silenciar en las pruebas con LTECH_SIN_REGISTRO=1. */
const silencio = () => process.env.LTECH_SIN_REGISTRO === "1";

export function registrarSeguridad(evento: EventoSeguridad, datos: Record<string, Valor> = {}): void {
  if (!silencio()) console.log(lineaRegistro("seguridad", { evento, ...datos }));
}

export function registrarPeticion(datos: { metodo: string; ruta: string; estado: number; ms: number; codigo?: string }): void {
  if (!silencio()) console.log(lineaRegistro("peticion", datos));
}

/**
 * Un fallo (o un *fallback*) al llamar a la IA: proveedor, motivo y, si los hay, estado HTTP, tipo y código de error,
 * categoría de un rechazo e id de la petición. Nunca el mensaje del proveedor ni nada de la conversación.
 */
export function registrarFalloIA(datos: {
  proveedor: string;
  motivo: string;
  estado?: number;
  tipo?: string;
  categoria?: string;
  /** `request-id` de Anthropic: con él, el soporte encuentra la petición. No identifica al usuario. */
  peticion?: string;
  /** `error.details.error_code` de Anthropic (p. ej. `enforced_spend_limit_reached`). */
  codigo?: string;
  /** Modelo que respondió (p. ej. el de un *fallback*). */
  modelo?: string;
}): void {
  if (!silencio()) console.error(lineaRegistro("fallo_ia", datos));
}

/**
 * Un fallo al llamar al servicio de voz: motivo y, si los hay, estado HTTP y código de error del servicio. Nunca el
 * audio, el texto ni el mensaje del servicio.
 */
export function registrarFalloVoz(datos: { motivo: string; ruta: string; estado?: number; codigo?: string }): void {
  if (!silencio()) console.error(lineaRegistro("fallo_voz", datos));
}

/** Errores inesperados: nombre, mensaje y pila. Nunca el `detail` de PostgreSQL, que puede llevar valores. */
export function registrarErrorInterno(error: unknown, datos: { metodo: string; ruta: string }): void {
  if (silencio()) return;
  const e = error instanceof Error ? error : new Error(String(error));
  const codigoPg = (error as { code?: unknown }).code;
  console.error(
    lineaRegistro("error_interno", {
      ...datos,
      nombre: e.name,
      mensaje: e.message,
      codigoPg: typeof codigoPg === "string" ? codigoPg : undefined,
    }),
  );
  if (e.stack) console.error(e.stack);
}
