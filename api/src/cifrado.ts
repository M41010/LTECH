/**
 * Cifrado de las transcripciones y del resto de texto personal (ADR 0003): AES-256-GCM con una clave de 32 bytes
 * (`CLAVE_CIFRADO`, en base64) y un nonce aleatorio de 12 bytes por valor.
 *
 * Formatos guardados (el prefijo de versión deja cambiar el esquema sin perder lo guardado):
 *
 * - `v2:<nonce>:<cifrado + etiqueta>` (actual). Lleva como datos asociados (AAD) `tabla:columna:id_fila`: un valor
 *   copiado a otra fila o a otra columna no se descifra. Se cifra siempre con `v2`.
 * - `v1:<nonce>:<cifrado + etiqueta>`, sin AAD. Solo se lee: al arrancar, `migrarCifrado` (cifrado-migracion.ts)
 *   reescribe a `v2` lo que quede.
 *
 * Además, de la misma clave se derivan con HKDF-SHA-256 claves para otros usos (p. ej. la huella del correo de los
 * registros), cada una con su etiqueta: así la clave de AES nunca se usa para otra cosa.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const ALGORITMO = "aes-256-gcm";
const BYTES_CLAVE = 32;
const BYTES_NONCE = 12;
const BYTES_ETIQUETA = 16;

export const MENSAJE_CLAVE_INVALIDA =
  "CLAVE_CIFRADO no es válida: tienen que ser exactamente 32 bytes en base64 (44 caracteres). " +
  "Genera una con node scripts/preparar-env.mjs o con " +
  "node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\".";

/** Convierte la clave en base64 a bytes. Lanza un error claro si no son exactamente 32 bytes en base64. */
export function leerClaveCifrado(base64: string): Buffer {
  const texto = base64.trim();
  const clave = Buffer.from(texto, "base64");
  // Buffer.from ignora en silencio lo que no es base64: se comprueba que la vuelta da el mismo texto.
  if (clave.length !== BYTES_CLAVE || clave.toString("base64") !== texto) throw new Error(MENSAJE_CLAVE_INVALIDA);
  return clave;
}

/** Dónde vive un valor cifrado: va en los datos asociados (AAD) del formato `v2`. */
export type Ubicacion = { tabla: string; columna: string; id: string };

const NOMBRE_SQL = /^[a-z_]+$/;

/** `tabla:columna:id`. Ni la tabla ni la columna pueden llevar `:` (son identificadores SQL). */
export function datosAsociados({ tabla, columna, id }: Ubicacion): Buffer {
  if (!NOMBRE_SQL.test(tabla) || !NOMBRE_SQL.test(columna) || !id) throw new Error("Ubicación de un valor cifrado no válida");
  return Buffer.from(`${tabla}:${columna}:${id}`, "utf8");
}

export type Cifrador = {
  /** Cifra en formato `v2`, atado a su ubicación. */
  cifrar: (texto: string, ubicacion: Ubicacion) => string;
  /** Descifra `v2` (comprobando la ubicación) o `v1` (sin AAD, formato antiguo). */
  descifrar: (valor: string, ubicacion: Ubicacion) => string;
  /** Solo para las pruebas y la migración: cifra en el formato antiguo, sin AAD. */
  cifrarV1: (texto: string) => string;
  /** Clave de 32 bytes derivada con HKDF-SHA-256 para otro uso, identificado por su etiqueta. */
  derivar: (etiqueta: string) => Buffer;
};

export const esCifradoV1 = (valor: string): boolean => valor.startsWith("v1:");
export const esCifradoV2 = (valor: string): boolean => valor.startsWith("v2:");

export function crearCifrador(clave: Buffer): Cifrador {
  if (clave.length !== BYTES_CLAVE) throw new Error(MENSAJE_CLAVE_INVALIDA);
  // Copia propia: si quien la pasó reutiliza el Buffer, la clave no cambia.
  const k = Buffer.from(clave);

  const sellar = (version: "v1" | "v2", texto: string, aad?: Buffer): string => {
    const nonce = randomBytes(BYTES_NONCE);
    const cifrador = createCipheriv(ALGORITMO, k, nonce, { authTagLength: BYTES_ETIQUETA });
    if (aad) cifrador.setAAD(aad);
    const cifrado = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final(), cifrador.getAuthTag()]);
    return `${version}:${nonce.toString("base64")}:${cifrado.toString("base64")}`;
  };

  const abrir = (valor: string, ubicacion: Ubicacion): string => {
    const partes = valor.split(":");
    const version = partes[0];
    if (partes.length !== 3 || (version !== "v1" && version !== "v2")) {
      throw new Error("Valor cifrado con un formato desconocido");
    }
    const nonce = Buffer.from(partes[1] ?? "", "base64");
    const datos = Buffer.from(partes[2] ?? "", "base64");
    if (nonce.length !== BYTES_NONCE || datos.length < BYTES_ETIQUETA) {
      throw new Error("Valor cifrado incompleto");
    }
    const descifrador = createDecipheriv(ALGORITMO, k, nonce, { authTagLength: BYTES_ETIQUETA });
    if (version === "v2") descifrador.setAAD(datosAsociados(ubicacion));
    descifrador.setAuthTag(datos.subarray(datos.length - BYTES_ETIQUETA));
    try {
      return Buffer.concat([
        descifrador.update(datos.subarray(0, datos.length - BYTES_ETIQUETA)),
        descifrador.final(),
      ]).toString("utf8");
    } catch {
      // Sin detalles: el mensaje puede acabar en un registro.
      throw new Error("No se puede descifrar: el valor está manipulado, se ha movido de sitio o se cifró con otra clave");
    }
  };

  return {
    cifrar: (texto, ubicacion) => sellar("v2", texto, datosAsociados(ubicacion)),
    descifrar: abrir,
    cifrarV1: (texto) => sellar("v1", texto),
    derivar: (etiqueta) => Buffer.from(hkdfSync("sha256", k, Buffer.alloc(0), `ltech:${etiqueta}`, BYTES_CLAVE)),
  };
}

let cifradorGlobal: Cifrador | null = null;

/** Fija la clave de la aplicación. `server.ts` la llama al arrancar con la de la configuración. */
export function iniciarCifrado(clave: Buffer): void {
  cifradorGlobal = crearCifrador(clave);
}

export function cifradorIniciado(): Cifrador {
  if (!cifradorGlobal) throw new Error("El cifrado no está iniciado: falta llamar a iniciarCifrado()");
  return cifradorGlobal;
}

export const cifrar = (texto: string, ubicacion: Ubicacion): string => cifradorIniciado().cifrar(texto, ubicacion);
export const descifrar = (valor: string, ubicacion: Ubicacion): string => cifradorIniciado().descifrar(valor, ubicacion);
export const derivarClave = (etiqueta: string): Buffer => cifradorIniciado().derivar(etiqueta);

/**
 * Una columna cifrada: cifra y descifra atando el valor a la fila. Todas están en `COLUMNAS_CIFRADAS`, que es
 * también la lista que recorre la migración del arranque.
 */
export type ColumnaCifrada = {
  tabla: string;
  columna: string;
  /** Columna con el id de la fila (la clave primaria). */
  columnaId: string;
  /** Si antes de `v2` se guardaba en claro (entonces, lo que no sea `v1` se cifra tal cual al migrar). */
  antesEnClaro: boolean;
  cifrar: (id: string, texto: string) => string;
  descifrar: (id: string, valor: string) => string;
};

function columna(tabla: string, nombre: string, opciones: { columnaId?: string; antesEnClaro?: boolean } = {}): ColumnaCifrada {
  const ubicacion = (id: string): Ubicacion => ({ tabla, columna: nombre, id });
  return {
    tabla,
    columna: nombre,
    columnaId: opciones.columnaId ?? "id",
    antesEnClaro: opciones.antesEnClaro ?? false,
    cifrar: (id, texto) => cifrar(texto, ubicacion(id)),
    descifrar: (id, valor) => descifrar(valor, ubicacion(id)),
  };
}

/** Todo el texto personal cifrado de la base de datos (ADR 0003). */
export const CIFRADAS = {
  mensaje: columna("mensajes_sesion", "contenido"),
  palabrasDudosas: columna("mensajes_sesion", "palabras_dudosas"),
  promptSistema: columna("sesiones", "prompt_sistema"),
  resumen: columna("sesiones", "resumen"),
  tareaManana: columna("sesiones", "tarea_manana"),
  analisis: columna("analisis_sesion", "datos", { columnaId: "sesion_id" }),
  justificacion: columna("evaluaciones", "justificacion"),
  comentarioCambios: columna("evaluaciones", "comentario_cambios"),
  errorDicho: columna("errores", "dicho"),
  errorCorreccion: columna("errores", "correccion"),
  errorExplicacion: columna("errores", "explicacion", { antesEnClaro: true }),
  aparicionDicho: columna("apariciones_error", "dicho"),
  aparicionCorreccion: columna("apariciones_error", "correccion"),
  aparicionExplicacion: columna("apariciones_error", "explicacion", { antesEnClaro: true }),
  tarjetaEjemplo: columna("tarjetas_vocabulario", "ejemplo", { antesEnClaro: true }),
} as const satisfies Record<string, ColumnaCifrada>;

export const COLUMNAS_CIFRADAS: readonly ColumnaCifrada[] = Object.values(CIFRADAS);
