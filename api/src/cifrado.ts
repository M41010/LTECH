/**
 * Cifrado de las transcripciones y del resto de texto personal (ADR 0003): AES-256-GCM con una clave de 32 bytes
 * (`CLAVE_CIFRADO`, en base64) y un nonce aleatorio de 12 bytes por valor.
 *
 * Formato guardado: `v1:<nonce en base64>:<texto cifrado + etiqueta de 16 bytes, en base64>`. El prefijo de
 * versión deja rotar la clave o cambiar el algoritmo más adelante sin perder lo guardado.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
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

export type Cifrador = {
  cifrar: (texto: string) => string;
  descifrar: (valor: string) => string;
};

export function crearCifrador(clave: Buffer): Cifrador {
  if (clave.length !== BYTES_CLAVE) throw new Error(MENSAJE_CLAVE_INVALIDA);
  // Copia propia: si quien la pasó reutiliza el Buffer, la clave no cambia.
  const k = Buffer.from(clave);
  return {
    cifrar(texto) {
      const nonce = randomBytes(BYTES_NONCE);
      const cifrador = createCipheriv(ALGORITMO, k, nonce, { authTagLength: BYTES_ETIQUETA });
      const cifrado = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final(), cifrador.getAuthTag()]);
      return `${VERSION}:${nonce.toString("base64")}:${cifrado.toString("base64")}`;
    },
    descifrar(valor) {
      const partes = valor.split(":");
      if (partes.length !== 3 || partes[0] !== VERSION) {
        throw new Error("Valor cifrado con un formato desconocido");
      }
      const nonce = Buffer.from(partes[1] ?? "", "base64");
      const datos = Buffer.from(partes[2] ?? "", "base64");
      if (nonce.length !== BYTES_NONCE || datos.length < BYTES_ETIQUETA) {
        throw new Error("Valor cifrado incompleto");
      }
      const descifrador = createDecipheriv(ALGORITMO, k, nonce, { authTagLength: BYTES_ETIQUETA });
      descifrador.setAuthTag(datos.subarray(datos.length - BYTES_ETIQUETA));
      try {
        return Buffer.concat([
          descifrador.update(datos.subarray(0, datos.length - BYTES_ETIQUETA)),
          descifrador.final(),
        ]).toString("utf8");
      } catch {
        // Sin detalles: el mensaje puede acabar en un registro.
        throw new Error("No se puede descifrar: el valor está manipulado o se cifró con otra clave");
      }
    },
  };
}

let cifradorGlobal: Cifrador | null = null;

/** Fija la clave de la aplicación. `server.ts` la llama al arrancar con la de la configuración. */
export function iniciarCifrado(clave: Buffer): void {
  cifradorGlobal = crearCifrador(clave);
}

function cifradorIniciado(): Cifrador {
  if (!cifradorGlobal) throw new Error("El cifrado no está iniciado: falta llamar a iniciarCifrado()");
  return cifradorGlobal;
}

export const cifrar = (texto: string): string => cifradorIniciado().cifrar(texto);
export const descifrar = (valor: string): string => cifradorIniciado().descifrar(valor);
