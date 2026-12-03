/**
 * La cuenta propia desde la app (ADR 0016 y 0017): crear la cuenta con una invitación, cambiar la contraseña, exportar
 * los datos y borrar la cuenta. Sin React ni módulos nativos: lo que se puede probar sin teléfono.
 */
import { type ClienteApi, ErrorApi, mensajeDeError } from "./api";

/** La de la API (`api/src/contrasenas.ts`); la política completa (filtradas, nombre, correo) la comprueba la API. */
export const LONGITUD_MINIMA_CONTRASENA = 12;

/** Lo que hay que escribir para confirmar el borrado de la cuenta (además de la contraseña). */
export const FRASE_BORRAR = "BORRAR";

/** Si lo escrito confirma el borrado: «BORRAR», sin distinguir mayúsculas ni espacios alrededor. */
export function confirmaBorrado(texto: string): boolean {
  return texto.trim().toUpperCase() === FRASE_BORRAR;
}

/**
 * El código de invitación a partir de lo que pega la persona: el código solo o el enlace entero
 * (`…/registro?invitacion=<código>`). `undefined` si no hay nada.
 */
export function codigoDeInvitacion(texto: string): string | undefined {
  const limpio = texto.trim();
  if (!limpio) return undefined;
  const enEnlace = /[?&]invitacion=([^&#\s]+)/.exec(limpio);
  if (enEnlace?.[1]) {
    try {
      return decodeURIComponent(enEnlace[1]);
    } catch {
      return enEnlace[1];
    }
  }
  return limpio;
}

export type DatosRegistro = { nombre: string; correo: string; contrasena: string; repetida: string; invitacion: string; tokenPrimeraCuenta?: string };
export type CamposRegistro = "nombre" | "correo" | "contrasena" | "repetida" | "invitacion" | "tokenPrimeraCuenta";

/** Lo que se puede comprobar antes de mandar el alta. Vacío si todo está bien. */
export function problemasRegistro(datos: DatosRegistro): Partial<Record<CamposRegistro, string>> {
  const problemas: Partial<Record<CamposRegistro, string>> = {};
  if (!datos.nombre.trim()) problemas.nombre = "Escribe tu nombre.";
  if (!datos.correo.trim()) problemas.correo = "Escribe tu correo.";
  const contrasena = problemaContrasenaNueva(datos.contrasena, datos.repetida);
  if (contrasena) problemas[contrasena.campo === "nueva" ? "contrasena" : "repetida"] = contrasena.mensaje;
  return problemas;
}

const CAMPOS_API_REGISTRO: readonly string[] = ["nombre", "correo", "contrasena", "invitacion", "tokenPrimeraCuenta"];
const CODIGOS_INVITACION: readonly string[] = ["invitacion_no_valida", "invitacion_otro_correo", "registro_cerrado"];

/**
 * Un fallo del alta, repartido para la pantalla: los mensajes por campo (los de la invitación, junto al campo de la
 * invitación), el general si no hay ninguno, y si la API pide el código de la primera cuenta.
 */
export function erroresRegistro(error: unknown): { campos: Partial<Record<CamposRegistro, string>>; general: string | null; pideToken: boolean } {
  const campos: Partial<Record<CamposRegistro, string>> = {};
  if (error instanceof ErrorApi) {
    for (const [campo, mensaje] of Object.entries(error.campos ?? {})) {
      if (CAMPOS_API_REGISTRO.includes(campo)) campos[campo as CamposRegistro] = mensaje;
    }
    if (CODIGOS_INVITACION.includes(error.codigo) && !campos.invitacion) campos.invitacion = error.mensaje;
  }
  const pideToken = error instanceof ErrorApi && error.codigo === "token_primera_cuenta";
  if (pideToken && !campos.tokenPrimeraCuenta && error instanceof ErrorApi) campos.tokenPrimeraCuenta = error.mensaje;
  return { campos, general: Object.keys(campos).length > 0 ? null : mensajeDeError(error), pideToken };
}

/** El cuerpo de `POST /api/auth/registro` desde la app (`cliente: "movil"`, ADR 0017). */
export function cuerpoRegistro(datos: DatosRegistro) {
  const invitacion = codigoDeInvitacion(datos.invitacion);
  const token = datos.tokenPrimeraCuenta?.trim();
  return {
    nombre: datos.nombre.trim(),
    correo: datos.correo.trim(),
    contrasena: datos.contrasena,
    ...(invitacion ? { invitacion } : {}),
    ...(token ? { tokenPrimeraCuenta: token } : {}),
    cliente: "movil" as const,
  };
}

/** La contraseña nueva: longitud mínima y que las dos coincidan. El resto lo dice la API. */
export function problemaContrasenaNueva(nueva: string, repetida: string): { campo: "nueva" | "repetida"; mensaje: string } | null {
  if (nueva.length < LONGITUD_MINIMA_CONTRASENA) {
    return { campo: "nueva", mensaje: `La contraseña necesita al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres. Prueba con una frase de varias palabras.` };
  }
  if (nueva !== repetida) return { campo: "repetida", mensaje: "Las dos contraseñas no coinciden. Escríbela otra vez." };
  return null;
}

/** El aviso tras cambiar la contraseña, con las sesiones que se han cerrado en otros dispositivos. */
export function textoContrasenaCambiada(sesionesCerradas: number): string {
  if (sesionesCerradas <= 0) return "Contraseña cambiada. No tenías otras sesiones abiertas.";
  const cuantas = sesionesCerradas === 1 ? "se ha cerrado 1 sesión" : `se han cerrado ${sesionesCerradas} sesiones`;
  return `Contraseña cambiada. En otros dispositivos ${cuantas}; esta sigue abierta.`;
}

// ---------------------------------------------------------------------------------------------------------
// Exportar mis datos
// ---------------------------------------------------------------------------------------------------------

export const RUTA_EXPORTACION = "/cuenta/exportacion";
/** La exportación de una cuenta con años de sesiones puede tardar: más que el plazo normal. */
export const PLAZO_EXPORTACION_MS = 180_000;
export const FORMATO_EXPORTACION = "ltech-exportacion/";

/** `ltech-mis-datos-AAAA-MM-DD.json`, con la fecha local. */
export function nombrePorDefecto(ahora: Date): string {
  const dos = (n: number) => String(n).padStart(2, "0");
  return `ltech-mis-datos-${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}.json`;
}

/**
 * El nombre del archivo a partir de `Content-Disposition` (`attachment; filename="…"`), reducido a letras, números,
 * puntos, guiones y guiones bajos y terminado en `.json`: no puede salir de la carpeta en la que se guarda.
 */
export function nombreArchivoExportacion(contentDisposition: string | null, ahora: Date): string {
  const nombre = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(contentDisposition ?? "")?.[1];
  const limpio = (nombre ?? "").replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "");
  if (!limpio) return nombrePorDefecto(ahora);
  return limpio.toLowerCase().endsWith(".json") ? limpio : `${limpio}.json`;
}

export const MENSAJE_EXPORTACION_INCOMPLETA =
  "La descarga de tus datos se ha cortado a mitad y el archivo estaría incompleto, así que no se ha guardado. Inténtalo otra vez con buena conexión.";

/** Comprueba que lo descargado es la exportación entera: si la conexión se cortó a mitad, no es JSON válido. */
export function comprobarExportacion(texto: string): void {
  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new ErrorApi({ estado: 200, codigo: "exportacion_incompleta", mensaje: MENSAJE_EXPORTACION_INCOMPLETA });
  }
  const formato = typeof datos === "object" && datos !== null ? (datos as { formato?: unknown }).formato : undefined;
  if (typeof formato !== "string" || !formato.startsWith(FORMATO_EXPORTACION)) {
    throw new ErrorApi({
      estado: 200,
      codigo: "respuesta_invalida",
      mensaje: "El servidor ha respondido algo que no es una exportación de LTECH. Comprueba que la dirección es la de LTECH.",
    });
  }
}

export type Exportacion = { nombre: string; contenido: string };

/** Descarga `GET /api/cuenta/exportacion` con la sesión de la app y comprueba que ha llegado entera. */
export async function descargarExportacion(api: ClienteApi, ahora: Date = new Date()): Promise<Exportacion> {
  const respuesta = await api.abrir(RUTA_EXPORTACION, { plazoMs: PLAZO_EXPORTACION_MS });
  let contenido: string;
  try {
    contenido = await respuesta.text();
  } catch {
    throw new ErrorApi({ estado: 0, codigo: "exportacion_incompleta", mensaje: MENSAJE_EXPORTACION_INCOMPLETA });
  }
  comprobarExportacion(contenido);
  return { nombre: nombreArchivoExportacion(respuesta.headers.get("content-disposition"), ahora), contenido };
}
