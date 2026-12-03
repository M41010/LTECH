/**
 * `/api/sesiones`: abrir una sesión con el tutor, ver una, enviar mensajes (respuesta en streaming SSE),
 * finalizarla (análisis o evaluación) y borrarla (docs/API.md).
 */
import { type EventoError, type EventoFin, type Mensaje, ORIGENES_MENSAJE, TIPOS_SESION } from "@nucleo/tipos";
import express, { type Response, type Router } from "express";
import { z } from "zod";
import { requiereSesion, usuarioDe } from "../auth.js";
import { mensajesParaIA } from "../dominio/contexto.js";
import { dudosasDelMensaje, esquemaPalabrasDudosas } from "../dominio/voz.js";
import { ErrorApi, validar } from "../errores.js";
import { consumirConversacion, IAAbortada } from "../ia/proveedor.js";
import type { Pool } from "../db.js";
import { huellaLimite, type Liberar, reservarHueco } from "../limites.js";
import { registrarErrorInterno } from "../registro.js";
import {
  abrirSesion,
  borrarSesion,
  type Dependencias,
  detalleSesion,
  empezarTurno,
  finalizarSesion,
  guardarRespuesta,
} from "../servicios/sesiones.js";
import { idDeRuta, señalDeCierre } from "./comun.js";

export const LONGITUD_MAXIMA_MENSAJE = 4000;
/** Un comentario SSE cada cierto tiempo para que ningún proxy cierre la conexión por inactividad. */
const MS_LATIDO = 15_000;

const esquemaAbrir = z.object({
  perfilId: z.uuid({ error: "Indica el perfil (su id)." }),
  tipo: z.enum(TIPOS_SESION, { error: "El tipo debe ser «conversacion», «leccion» o «evaluacion»." }),
});

const esquemaMensaje = z.object({
  contenido: z
    .string({ error: "Escribe un mensaje." })
    .refine((texto) => texto.trim().length > 0, "Escribe un mensaje.")
    .refine((texto) => texto.length <= LONGITUD_MAXIMA_MENSAJE, `El mensaje no puede pasar de ${LONGITUD_MAXIMA_MENSAJE} caracteres.`),
  // Dictado por voz (ADR 0013): el texto transcrito, revisado por el alumno, y las palabras que se entendieron con
  // poca confianza. Sin `origen`, escrito.
  origen: z.enum(ORIGENES_MENSAJE, { error: "El origen debe ser «texto» o «voz»." }).default("texto"),
  palabrasDudosas: esquemaPalabrasDudosas.optional(),
});

const errorNoEncontrada = () => new ErrorApi(404, "no_encontrado", "No existe esa sesión. Puede que se haya borrado: vuelve al inicio.");

const errorOcupada = () =>
  new ErrorApi(409, "sesion_ocupada", "El tutor todavía está con tu mensaje anterior. Espera a que termine y vuelve a intentarlo.");

/**
 * Ocupa una sesión mientras tiene una llamada a la IA en marcha (un turno o la finalización), o lanza
 * `409 sesion_ocupada`. Evita dos turnos a la vez en la misma sesión o finalizarla mientras el tutor responde. Va en
 * la tabla `limites` (un hueco por sesión, ADR 0019): vale con varias copias de la API, y si una se cae a mitad, la
 * sesión se libera sola en un minuto. Hay que esperar a lo que devuelve antes de responder.
 *
 * Primero, en la misma transacción, comprueba que la sesión es de quien la pide: con el id de una sesión ajena (o que
 * no existe) responde `404` sin ocuparla, así que nadie puede tener «ocupada» la sesión de otro.
 */
async function ocuparSesion(pool: Pool, sesionId: string, usuarioId: string): Promise<Liberar> {
  const liberar = await reservarHueco(pool, {
    grupo: `sesion:${huellaLimite("sesion", sesionId)}`,
    maximo: 1,
    usuarioId,
    comprobar: async (cliente) => {
      const { rowCount } = await cliente.query(
        "SELECT 1 FROM sesiones s JOIN perfiles_idioma p ON p.id = s.perfil_id WHERE s.id = $1 AND p.usuario_id = $2",
        [sesionId, usuarioId],
      );
      if (!rowCount) throw errorNoEncontrada();
    },
    que: "si la sesión está libre",
  });
  if (!liberar) throw errorOcupada();
  return liberar;
}

function escribirEvento(res: Response, evento: string, datos: unknown): void {
  res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
}

export function crearRutasSesiones(deps: Dependencias): Router {
  const { pool, ia, limitesIA, mensajesContexto } = deps;
  const router = express.Router();
  router.use(requiereSesion(pool));

  router.post("/", async (req, res) => {
    const usuario = usuarioDe(req);
    const { perfilId, tipo } = validar(esquemaAbrir, req.body);
    const { sesion, mensajes, nueva } = await abrirSesion(deps, usuario, perfilId, tipo, señalDeCierre(res));
    res.status(nueva ? 201 : 200).json({ sesion, mensajes });
  });

  router.get("/:id", async (req, res) => {
    res.json(await detalleSesion(pool, usuarioDe(req).id, idDeRuta(req.params.id, errorNoEncontrada)));
  });

  router.delete("/:id", async (req, res) => {
    await borrarSesion(pool, usuarioDe(req).id, idDeRuta(req.params.id, errorNoEncontrada));
    res.status(204).end();
  });

  router.post("/:id/finalizar", async (req, res) => {
    const usuario = usuarioDe(req);
    const id = idDeRuta(req.params.id, errorNoEncontrada);
    const liberar = await ocuparSesion(pool, id, usuario.id);
    let resultado: Awaited<ReturnType<typeof finalizarSesion>>;
    try {
      resultado = await finalizarSesion(deps, usuario.id, id, señalDeCierre(res));
    } finally {
      // Antes de responder: la petición siguiente ya encuentra la sesión libre.
      await liberar();
    }
    res.json(resultado);
  });

  /**
   * Un turno: guarda el mensaje del usuario, llama a la IA en streaming y reenvía cada trozo como `delta`;
   * al terminar guarda la respuesta y manda `fin`. Cualquier fallo después de empezar el streaming va como
   * evento `error`. Si el cliente se desconecta, se cancela la llamada a la IA y no se guarda la respuesta.
   */
  router.post("/:id/mensajes", async (req, res) => {
    const usuario = usuarioDe(req);
    const id = idDeRuta(req.params.id, errorNoEncontrada);
    const { contenido, origen, palabrasDudosas } = validar(esquemaMensaje, req.body);
    // Solo cuentan las palabras dudosas que siguen en el texto enviado (el alumno puede haberlo corregido).
    const voz = origen === "voz" ? { palabrasDudosas: dudosasDelMensaje(contenido, palabrasDudosas ?? []) } : undefined;
    // Desde ya: si el cliente se va mientras se guarda su mensaje, tampoco se llama a la IA.
    const cancelar = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) cancelar.abort();
    });
    const liberarSesion = await ocuparSesion(pool, id, usuario.id);
    let latido: NodeJS.Timeout | undefined;
    let liberarIA: Liberar | undefined;
    try {
      // Hasta aquí, los errores (404, 409, 429…) son respuestas JSON normales. La cuota va antes de guardar el
      // mensaje: sin cuota, no queda un mensaje sin respuesta.
      liberarIA = await limitesIA.reservar(usuario.id);
      const { mensajeUsuario, sistema, historial } = await empezarTurno(pool, usuario.id, id, contenido, voz);
      if (cancelar.signal.aborted) return;

      res.status(200).set({
        "Content-Type": "text/event-stream; charset=utf-8",
        // no-transform: sin él, la compresión de Next.js retiene los trozos (docs/API.md).
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      });
      res.flushHeaders();
      latido = setInterval(() => res.write(": latido\n\n"), MS_LATIDO);

      let mensajeTutor: Mensaje;
      try {
        const turno = ia.conversar({ sistema, mensajes: mensajesParaIA(historial, mensajesContexto), esfuerzo: "low", señal: cancelar.signal });
        const resultado = await consumirConversacion(turno, (texto) => escribirEvento(res, "delta", { texto }));
        mensajeTutor = await guardarRespuesta(pool, usuario.id, id, resultado.texto, resultado.modelo);
      } catch (error) {
        if (error instanceof IAAbortada || cancelar.signal.aborted) return;
        const codigo = error instanceof ErrorApi ? error.codigo : "error_interno";
        if (!(error instanceof ErrorApi)) registrarErrorInterno(error, { metodo: req.method, ruta: req.originalUrl.split("?")[0] ?? "" });
        res.locals.codigoError = codigo;
        const evento: Omit<EventoError, "tipo"> = {
          codigo,
          mensaje: error instanceof ErrorApi ? error.message : "Algo ha fallado en el servidor. Tu mensaje se ha guardado: vuelve a enviarlo en un momento.",
        };
        escribirEvento(res, "error", evento);
        return;
      }
      const fin: Omit<EventoFin, "tipo"> = { mensajeUsuario, mensajeTutor };
      escribirEvento(res, "fin", fin);
    } finally {
      if (latido) clearInterval(latido);
      // Antes de cerrar la respuesta: el mensaje siguiente ya encuentra libres la sesión y el hueco de la IA.
      await liberarIA?.();
      await liberarSesion();
      if (res.headersSent && !res.writableEnded) res.end();
    }
  });

  return router;
}
