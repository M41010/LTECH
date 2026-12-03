/**
 * Voz (ADR 0013, `docs/API.md`): qué ofrece la instalación (`GET /api/capacidades`), transcribir lo que dice el alumno
 * (`POST /api/sesiones/:id/transcripcion`) y leer en voz alta un mensaje del tutor
 * (`POST /api/sesiones/:id/mensajes/:mensajeId/audio?parte=N`, en Ogg/Opus o, con `&formato=wav`, en WAV).
 *
 * La API hace de intermediaria con el servicio `voz` (red interna): comprueba sesión, `Origin` (global), dueño,
 * tipo y tamaño del audio y los límites de voz del usuario, y no guarda nada: ni el audio ni el texto tocan el disco
 * ni los registros. El texto transcrito solo se guarda si el alumno lo envía como mensaje.
 */
import { partesParaLeer } from "@nucleo/lectura";
import type { Capacidades } from "@nucleo/tipos";
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { requiereSesion, usuarioDe } from "../auth.js";
import type { Pool } from "../db.js";
import { resumirTranscripcion } from "../dominio/voz.js";
import { ErrorApi, validar } from "../errores.js";
import type { LimitesIA } from "../ia/limites.js";
import { errorMensajeNoEncontrado, errorSesionNoEncontrada, idiomaDeSesionAbierta, mensajeDelTutor } from "../servicios/voz.js";
import { errorAudioDemasiadoGrande, errorAudioInvalido, errorVozDesactivada, FORMATOS_AUDIO_VOZ, type ServicioVoz } from "../voz/servicio.js";
import { idDeRuta, señalDeCierre } from "./comun.js";

/** Tipos de audio que se aceptan (los mismos que el servicio, salvo `application/octet-stream`). */
export const TIPOS_AUDIO = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/opus",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
]);

/** VOZ_MAX_MB_AUDIO por defecto (10 MB): unos 40 minutos de Opus a 32 kbit/s, de sobra para una intervención. */
export const MAX_BYTES_AUDIO_POR_DEFECTO = 10 * 1024 * 1024;

export type DependenciasVoz = {
  pool: Pool;
  voz: ServicioVoz;
  /** Concurrencia y cuota diaria de peticiones de voz por usuario (`uso_voz`). */
  limitesVoz: LimitesIA;
  maxBytesAudio: number;
};

/** `audio/webm;codecs=opus` → `audio/webm`, si es uno de los admitidos; si no, `415 audio_invalido`. */
export function tipoDeAudio(cabecera: string | undefined): string {
  const tipo = (cabecera ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!TIPOS_AUDIO.has(tipo)) {
    throw new ErrorApi(
      415,
      "audio_invalido",
      "Envía la grabación tal cual en el cuerpo, con un Content-Type de audio (audio/webm, audio/ogg, audio/mp4 o audio/wav).",
    );
  }
  return tipo;
}

/** Lee el cuerpo crudo con tope de tamaño. Vacío: `400 audio_invalido`; demasiado grande: `413 audio_demasiado_grande`. */
async function leerAudio(req: Request, res: Response, maxBytes: number): Promise<Buffer> {
  const lector = express.raw({ type: () => true, limit: maxBytes });
  try {
    await new Promise<void>((resolve, reject) =>
      lector(req, res, (error?: unknown) => (error ? reject(error instanceof Error ? error : new Error("Fallo al leer el audio")) : resolve())),
    );
  } catch (error) {
    if ((error as { type?: unknown } | null)?.type === "entity.too.large") throw errorAudioDemasiadoGrande();
    throw errorAudioInvalido(400);
  }
  const cuerpo: unknown = req.body;
  if (!Buffer.isBuffer(cuerpo) || cuerpo.length === 0) {
    throw new ErrorApi(400, "audio_invalido", "La grabación ha llegado vacía. Vuelve a grabar y comprueba que el micrófono funciona.");
  }
  return cuerpo;
}

const esquemaParte = z.object({
  parte: z.coerce.number({ error: "La parte debe ser un número." }).int("La parte debe ser un número entero.").min(0, "La parte empieza en 0.").default(0),
  /** `ogg` (Opus, por defecto) o `wav` (la app en iOS, que no reproduce Ogg; ADR 0018). */
  formato: z.enum(["ogg", "wav"], { error: "El formato debe ser «ogg» o «wav»." }).default("ogg"),
});

/** `GET /api/capacidades`: si la voz está activada y el servicio responde (con caché corta). */
export function crearRutasCapacidades({ pool, voz }: Pick<DependenciasVoz, "pool" | "voz">): Router {
  const router = express.Router();
  router.get("/", requiereSesion(pool), async (_req, res) => {
    const capacidades: Capacidades = { voz: await voz.disponible() };
    res.json(capacidades);
  });
  return router;
}

/**
 * Rutas de voz de una sesión, montadas en `/api/sesiones` junto a las de `sesiones.ts`. Cada ruta pide la sesión por
 * su cuenta (no `router.use`): así el resto de `/api/sesiones/*` no la comprueba dos veces.
 */
export function crearRutasVoz({ pool, voz, limitesVoz, maxBytesAudio }: DependenciasVoz): Router {
  const router = express.Router();

  router.post("/:id/transcripcion", requiereSesion(pool), async (req, res) => {
    const usuario = usuarioDe(req);
    const id = idDeRuta(req.params.id, errorSesionNoEncontrada);
    // Antes de leer el audio: el tipo, el tamaño declarado, la sesión y que la voz esté activada.
    const tipo = tipoDeAudio(req.get("content-type"));
    const declarado = Number(req.get("content-length"));
    if (Number.isFinite(declarado) && declarado > maxBytesAudio) throw errorAudioDemasiadoGrande();
    const idioma = await idiomaDeSesionAbierta(pool, usuario.id, id);
    if (!voz.activado) throw errorVozDesactivada();
    const audio = await leerAudio(req, res, maxBytesAudio);

    const liberar = await limitesVoz.reservar(usuario.id);
    let respuesta: Awaited<ReturnType<typeof voz.transcribir>>;
    try {
      respuesta = await voz.transcribir(audio, tipo, idioma, señalDeCierre(res));
    } finally {
      // Antes de responder: la petición siguiente ya encuentra libre el hueco.
      await liberar();
    }
    res.json(resumirTranscripcion(respuesta));
  });

  router.post("/:id/mensajes/:mensajeId/audio", requiereSesion(pool), async (req, res) => {
    const usuario = usuarioDe(req);
    const id = idDeRuta(req.params.id, errorSesionNoEncontrada);
    const mensajeId = idDeRuta(req.params.mensajeId, errorMensajeNoEncontrado);
    const { parte, formato } = validar(esquemaParte, req.query);
    const { contenido, idioma } = await mensajeDelTutor(pool, usuario.id, id, mensajeId);
    const { partes, recortado } = partesParaLeer(contenido);
    if (partes.length === 0) {
      throw new ErrorApi(409, "sin_texto_para_leer", "Este mensaje no tiene texto que leer en voz alta.");
    }
    const texto = partes[parte];
    if (texto === undefined) {
      throw new ErrorApi(400, "datos_invalidos", "Hay datos que no son válidos. Revisa los campos marcados.", {
        parte: `Este mensaje se lee en ${partes.length} ${partes.length === 1 ? "parte" : "partes"} (de 0 a ${partes.length - 1}).`,
      });
    }
    if (!voz.activado) throw errorVozDesactivada();

    const liberar = await limitesVoz.reservar(usuario.id);
    let audio: Awaited<ReturnType<typeof voz.sintetizar>>;
    try {
      audio = await voz.sintetizar(texto, idioma, señalDeCierre(res), formato);
    } finally {
      await liberar();
    }
    res.set({
      "Content-Type": FORMATOS_AUDIO_VOZ[formato],
      "X-Partes": String(partes.length),
      "X-Recortado": recortado ? "1" : "0",
    });
    res.send(audio);
  });

  return router;
}
