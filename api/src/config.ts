/**
 * Configuración de la API desde las variables de entorno, validada con zod al arrancar. Si algo falta o no
 * vale, el arranque falla con un mensaje que dice qué variable revisar (ver `.env.example`).
 */
import { isIP } from "node:net";
import { z } from "zod";
import { DIAS_REEVALUACION_POR_DEFECTO } from "@nucleo/reevaluacion";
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

const entero = (min: number, max: number) =>
  z.coerce
    .number({ error: "debe ser un número" })
    .int("debe ser un número entero")
    .min(min, `como mínimo ${min}`)
    .max(max, `como mucho ${max}`);

/** Nombres de rangos que entiende Express (proxy-addr). */
const RANGOS_CON_NOMBRE = new Set(["loopback", "linklocal", "uniquelocal"]);

/** Una IP, una subred (IP/prefijo) o un rango con nombre. Nunca «todo»: `trust proxy` no puede ser `true`. */
function esProxyValido(texto: string): boolean {
  if (RANGOS_CON_NOMBRE.has(texto)) return true;
  const [ip = "", prefijo, ...resto] = texto.split("/");
  const version = isIP(ip);
  if (!version || resto.length) return false;
  if (prefijo === undefined) return true;
  const bits = Number(prefijo);
  return /^\d{1,3}$/.test(prefijo) && bits >= 1 && bits <= (version === 4 ? 32 : 128);
}

/**
 * Desde dónde se cree `X-Forwarded-For` (ADR 0010): lista separada por comas de IP, subredes y rangos con nombre
 * de Express (`loopback`, `linklocal`, `uniquelocal`). `0` = de ningún sitio. Por defecto, loopback y las redes
 * privadas: en Docker, la web llega a la API desde la red del proyecto.
 */
const proxiesDeConfianza = z
  .string()
  .default("loopback,uniquelocal")
  .transform((texto, ctx) => {
    if (texto.trim() === "0") return [];
    const lista = texto.split(",").map((p) => p.trim()).filter(Boolean);
    const malos = lista.filter((p) => !esProxyValido(p));
    if (malos.length || lista.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: `«${malos.join(", ") || texto}» no vale: usa IP, subredes (p. ej. 172.16.0.0/12) o loopback, linklocal y uniquelocal, separados por comas; o 0`,
      });
      return z.NEVER;
    }
    return lista;
  });

const esquemaEntorno = z
  .object({
    PORT: z.coerce.number({ error: "debe ser un número" }).int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string({ error: "falta (por ejemplo, postgres://usuario:contraseña@servidor:5432/ltech)" })
      .regex(/^postgres(ql)?:\/\//, "debe empezar por postgres://"),
    CLAVE_CIFRADO: z.string({ error: "falta. Genera una con node scripts/preparar-env.mjs" }),
    REGISTRO_ABIERTO: interruptor,
    // Si está, la primera cuenta (la del admin) solo se crea con este código (ADR 0016). Sin él, quien llegue primero.
    TOKEN_PRIMERA_CUENTA: z
      .string()
      .trim()
      .min(20, "debe tener al menos 20 caracteres (genera uno con node -e \"console.log(require('crypto').randomBytes(24).toString('base64url'))\")")
      .max(200, "como mucho 200 caracteres")
      .optional(),
    COOKIE_SEGURA: interruptor,
    PROXIES_DE_CONFIANZA: proxiesDeConfianza,
    ORIGENES_PERMITIDOS: z
      .string()
      .default("http://localhost:3000,http://127.0.0.1:3000")
      .transform((texto) => texto.split(",").map((o) => o.trim()).filter(Boolean))
      .pipe(z.array(origen).min(1, "indica al menos un origen")),
    // ---- IA (ADR 0001) ----
    IA_PROVEEDOR: z.enum(["anthropic", "ollama", "falso"], { error: "debe ser anthropic, ollama o falso" }).default("falso"),
    IA_MODELO: z.string().trim().min(1, "no puede estar vacío").default("claude-opus-5-5"),
    ANTHROPIC_API_KEY: z.string().trim().optional(),
    OLLAMA_URL: z
      .string()
      .default("http://ollama:11434")
      .pipe(z.url({ protocol: /^https?$/, error: "debe ser una URL http(s), por ejemplo http://ollama:11434" })),
    OLLAMA_MODELO: z.string().trim().optional(),
    // Contexto (options.num_ctx) en tokens: el de Ollama por defecto es corto y recorta el prompt sin avisar.
    OLLAMA_CONTEXTO: entero(2048, 262_144).default(16_384),
    // ---- Límites de uso de la IA (src/ia/limites.ts) ----
    IA_LLAMADAS_DIARIAS: entero(1, 100_000).default(300),
    IA_CONCURRENCIA_POR_USUARIO: entero(1, 10).default(2),
    IA_MENSAJES_CONTEXTO: entero(4, 400).default(40),
    // ---- Voz (ADR 0011 y 0013): sin VOZ_URL, la voz está desactivada ----
    VOZ_URL: z
      .string()
      .pipe(z.url({ protocol: /^https?$/, error: "debe ser una URL http(s), por ejemplo http://voz:8000" }))
      .optional(),
    VOZ_MAX_MB_AUDIO: entero(1, 50).default(10),
    VOZ_PETICIONES_DIARIAS: entero(1, 100_000).default(600),
    // ---- Reevaluación periódica (ADR 0015) ----
    REEVALUACION_DIAS: entero(1, 365).default(DIAS_REEVALUACION_POR_DEFECTO),
    ERRORES_SESIONES_PARA_SUPERAR: z.coerce
      .number({ error: "debe ser un número" })
      .int("debe ser un número entero")
      .min(1, "como mínimo 1")
      .max(50, "como mucho 50")
      .default(5),
  })
  .superRefine((e, ctx) => {
    // Lo que exige cada proveedor: mejor no arrancar que fallar en la primera sesión.
    if (e.IA_PROVEEDOR === "anthropic" && !e.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY"],
        message: "falta, y IA_PROVEEDOR=anthropic la necesita. Créala en la consola de Anthropic o usa IA_PROVEEDOR=falso",
      });
    }
    if (e.IA_PROVEEDOR === "ollama" && !e.OLLAMA_MODELO) {
      ctx.addIssue({
        code: "custom",
        path: ["OLLAMA_MODELO"],
        message: "falta, y IA_PROVEEDOR=ollama la necesita (por ejemplo qwen3:14b; descárgalo antes con ollama pull)",
      });
    }
  });

export type ConfigIA =
  | { proveedor: "anthropic"; modelo: string; claveApi: string }
  | { proveedor: "ollama"; url: string; modelo: string; contexto: number }
  | { proveedor: "falso" };

export type Config = {
  puerto: number;
  urlBaseDatos: string;
  claveCifrado: Buffer;
  registroAbierto: boolean;
  /** Código que exige el alta de la primera cuenta (TOKEN_PRIMERA_CUENTA); null si no se exige. */
  tokenPrimeraCuenta: string | null;
  cookieSegura: boolean;
  /** Para `trust proxy` de Express; vacía, no se cree ninguna cabecera X-Forwarded-For. */
  proxiesDeConfianza: string[];
  origenesPermitidos: string[];
  ia: ConfigIA;
  /** Sesiones analizadas seguidas sin que aparezca un error para darlo por superado (ADR 0005). */
  erroresSesionesParaSuperar: number;
  /** Días entre una evaluación y la reevaluación siguiente (REEVALUACION_DIAS, ADR 0015). */
  diasReevaluacion: number;
  /** Límites de uso de la IA por usuario: llamadas al día, llamadas a la vez y mensajes de contexto por turno. */
  limitesIA: { llamadasDiarias: number; concurrencia: number; mensajesContexto: number };
  /** Servicio de voz: `null` sin VOZ_URL (voz desactivada). */
  voz: ConfigVoz | null;
};

export type ConfigVoz = {
  /** Sin barra final, p. ej. http://voz:8000. */
  url: string;
  /** Tamaño máximo del audio que la API acepta y reenvía (VOZ_MAX_MB_AUDIO, el mismo límite que el servicio). */
  maxBytesAudio: number;
  /** Peticiones de voz (transcripciones y partes de audio) por usuario y día UTC. */
  peticionesDiarias: number;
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
    tokenPrimeraCuenta: e.TOKEN_PRIMERA_CUENTA ?? null,
    cookieSegura: e.COOKIE_SEGURA,
    proxiesDeConfianza: e.PROXIES_DE_CONFIANZA,
    origenesPermitidos: e.ORIGENES_PERMITIDOS,
    ia: configIA(e),
    erroresSesionesParaSuperar: e.ERRORES_SESIONES_PARA_SUPERAR,
    diasReevaluacion: e.REEVALUACION_DIAS,
    limitesIA: {
      llamadasDiarias: e.IA_LLAMADAS_DIARIAS,
      concurrencia: e.IA_CONCURRENCIA_POR_USUARIO,
      mensajesContexto: e.IA_MENSAJES_CONTEXTO,
    },
    voz: e.VOZ_URL
      ? { url: e.VOZ_URL.replace(/\/+$/, ""), maxBytesAudio: e.VOZ_MAX_MB_AUDIO * 1024 * 1024, peticionesDiarias: e.VOZ_PETICIONES_DIARIAS }
      : null,
  };
}

function configIA(e: z.infer<typeof esquemaEntorno>): ConfigIA {
  switch (e.IA_PROVEEDOR) {
    case "anthropic":
      return { proveedor: "anthropic", modelo: e.IA_MODELO, claveApi: e.ANTHROPIC_API_KEY ?? "" };
    case "ollama":
      return { proveedor: "ollama", url: e.OLLAMA_URL.replace(/\/+$/, ""), modelo: e.OLLAMA_MODELO ?? "", contexto: e.OLLAMA_CONTEXTO };
    case "falso":
      return { proveedor: "falso" };
  }
}
