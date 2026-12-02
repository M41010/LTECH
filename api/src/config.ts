/**
 * Configuración de la API desde las variables de entorno, validada con zod al arrancar. Si algo falta o no
 * vale, el arranque falla con un mensaje que dice qué variable revisar (ver `.env.example`).
 */
import { z } from "zod";
import { leerClaveCifrado } from "./cifrado.js";

const interruptor = z.enum(["0", "1"], { error: "debe ser 0 o 1" }).default("0").transform((v) => v === "1");

const origen = z.string().transform((texto, ctx) => {
  try {
    const url = new URL(texto);
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin === texto) return url.origin;
  } catch {
    // Se informa abajo.
  }
  ctx.addIssue({ code: "custom", message: `«${texto}» no es un origen (esquema://servidor[:puerto], sin barra final)` });
  return z.NEVER;
});

const esquemaEntorno = z.object({
  PORT: z.coerce.number({ error: "debe ser un número" }).int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string({ error: "falta (por ejemplo, postgres://usuario:contraseña@servidor:5432/ltech)" })
    .regex(/^postgres(ql)?:\/\//, "debe empezar por postgres://"),
  CLAVE_CIFRADO: z.string({ error: "falta. Genera una con node scripts/preparar-env.mjs" }),
  REGISTRO_ABIERTO: interruptor,
  COOKIE_SEGURA: interruptor,
  PROXY_DE_CONFIANZA: interruptor,
  ORIGENES_PERMITIDOS: z
    .string()
    .default("http://localhost:3000,http://127.0.0.1:3000")
    .transform((texto) => texto.split(",").map((o) => o.trim()).filter(Boolean))
    .pipe(z.array(origen).min(1, "indica al menos un origen")),
});

export type Config = {
  puerto: number;
  urlBaseDatos: string;
  claveCifrado: Buffer;
  registroAbierto: boolean;
  cookieSegura: boolean;
  proxyDeConfianza: boolean;
  origenesPermitidos: string[];
};

/** Lee y valida la configuración. Lanza un Error con todas las variables que fallan, una por línea. */
export function cargarConfig(entorno: NodeJS.ProcessEnv = process.env): Config {
  // Una variable vacía en .env cuenta como no puesta: así se aplican los valores por defecto.
  const limpio = Object.fromEntries(Object.entries(entorno).filter(([, v]) => v !== undefined && v !== ""));
  const resultado = esquemaEntorno.safeParse(limpio);
  if (!resultado.success) {
    const lineas = resultado.error.issues.map((i) => `  - ${i.path.join(".") || "entorno"}: ${i.message}`);
    throw new Error(`Configuración no válida. Revisa estas variables de entorno (ver .env.example):\n${lineas.join("\n")}`);
  }
  const e = resultado.data;
  return {
    puerto: e.PORT,
    urlBaseDatos: e.DATABASE_URL,
    claveCifrado: leerClaveCifrado(e.CLAVE_CIFRADO),
    registroAbierto: e.REGISTRO_ABIERTO,
    cookieSegura: e.COOKIE_SEGURA,
    proxyDeConfianza: e.PROXY_DE_CONFIANZA,
    origenesPermitidos: e.ORIGENES_PERMITIDOS,
  };
}
