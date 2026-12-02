/**
 * `/api/perfiles`: los perfiles de idioma del usuario, su detalle, su currículo (y elegir unidad), sus sesiones,
 * errores, evaluaciones, tarjetas de vocabulario y su progreso (docs/API.md). Crear un perfil abre también la evaluación
 * inicial; la reevaluación periódica se puede posponer una semana (ADR 0015). La lista y el detalle llevan la racha de días, en la zona horaria del usuario (`?zona=`).
 */
import { ESTADOS_ERROR, MODOS } from "@nucleo/tipos";
import express, { type Router } from "express";
import { z } from "zod";
import { requiereSesion, usuarioDe } from "../auth.js";
import { enTransaccion } from "../db.js";
import { validar } from "../errores.js";
import {
  aPerfil as filaAPerfil,
  buscarPerfil,
  crearPerfil,
  elegirUnidad,
  errorPerfilNoEncontrado,
  type FilaPerfil,
  listarCurriculo,
  listarErrores,
  listarEvaluaciones,
  listarPerfiles,
  posponerReevaluacion,
} from "../servicios/perfiles.js";
import { abrirSesion, type Dependencias, listarSesiones, sesionesDestacadas } from "../servicios/sesiones.js";
import { progresoDePerfil, RACHA_VACIA, rachaDePerfil, rachasDePerfiles } from "../servicios/progreso.js";
import { contarPendientes, listarPendientes, listarTarjetas } from "../servicios/tarjetas.js";
import { esquemaZona } from "../dominio/zona.js";
import { idDeRuta, señalDeCierre } from "./comun.js";

const esquemaCrear = z.object({
  idioma: z.string({ error: "Elige un idioma." }).trim().toLowerCase().regex(/^[a-z]{2,3}$/, "Elige un idioma de la lista."),
  modo: z.enum(MODOS, { error: "El modo debe ser «perfeccionamiento» o «desde_cero»." }).optional(),
});

const esquemaUnidadActual = z.object({
  unidadId: z.uuid({ error: "Elige una unidad del currículo." }),
});

const esquemaFiltroErrores = z.object({
  estado: z.enum(ESTADOS_ERROR, { error: "El estado debe ser «activo» o «superado»." }).optional(),
});

/** Un entero de la query en [min, max]; sin valor, `porDefecto`. */
const enteroQuery = (nombre: string, min: number, max: number, porDefecto: number) =>
  z.coerce
    .number({ error: `${nombre} debe ser un número.` })
    .int(`${nombre} debe ser un número entero.`)
    .min(min, `${nombre} debe ser ${min} o más.`)
    .max(max, `${nombre} no puede pasar de ${max}.`)
    .default(porDefecto);

const esquemaPendientes = z.object({ limite: enteroQuery("El límite", 1, 100, 20) });

const esquemaListaTarjetas = z.object({
  busqueda: z.string({ error: "La búsqueda debe ser un texto." }).max(200, "La búsqueda no puede pasar de 200 caracteres.").optional(),
  pagina: enteroQuery("La página", 1, 10_000, 1),
  porPagina: enteroQuery("El tamaño de página", 1, 100, 50),
});

const esquemaConZona = z.object({ zona: esquemaZona });

const esquemaProgreso = z.object({
  zona: esquemaZona,
  desde: z.iso.date({ error: "«desde» debe ser una fecha con el formato AAAA-MM-DD." }).optional(),
});

/** Máximo de errores frecuentes en el detalle del perfil. */
const ERRORES_FRECUENTES = 5;

export function crearRutasPerfiles(deps: Dependencias): Router {
  const { pool } = deps;
  const router = express.Router();
  router.use(requiereSesion(pool));

  const perfilDe = (usuarioId: string, id: unknown) => buscarPerfil(pool, usuarioId, idDeRuta(id, errorPerfilNoEncontrado));
  // Cada respuesta con su hora: `reevaluacionPendiente` depende de ella (ADR 0015).
  const reglas = () => ({ diasReevaluacion: deps.diasReevaluacion, ahora: new Date() });
  const aPerfil = (fila: FilaPerfil) => filaAPerfil(fila, reglas());

  router.get("/", async (req, res) => {
    const { zona } = validar(esquemaConZona, req.query);
    const perfiles = await listarPerfiles(pool, usuarioDe(req).id, reglas());
    const rachas = await rachasDePerfiles(pool, perfiles.map((p) => p.id), zona, new Date());
    res.json({ perfiles: perfiles.map((p) => ({ ...p, racha: rachas.get(p.id) ?? { ...RACHA_VACIA } })) });
  });

  router.post("/", async (req, res) => {
    const usuario = usuarioDe(req);
    const { idioma, modo } = validar(esquemaCrear, req.body);
    const perfil = await enTransaccion(pool, (cliente) => crearPerfil(cliente, usuario.id, idioma, modo));
    // Fuera de la transacción: el saludo de la evaluación llama a la IA. Si falla, el perfil queda creado y la
    // evaluación se puede abrir después con POST /api/sesiones.
    const { sesion, mensajes } = await abrirSesion(deps, usuario, perfil.id, "evaluacion", señalDeCierre(res));
    res.status(201).json({ perfil: aPerfil(perfil), sesion, mensajes });
  });

  router.get("/:id", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const { zona } = validar(esquemaConZona, req.query);
    const ahora = new Date();
    const [erroresFrecuentes, vocabularioPendiente, destacadas, racha] = await Promise.all([
      listarErrores(pool, perfil.id, "activo", ERRORES_FRECUENTES),
      contarPendientes(pool, perfil.id, ahora),
      sesionesDestacadas(pool, perfil.id),
      rachaDePerfil(pool, perfil.id, zona, ahora),
    ]);
    res.json({ perfil: aPerfil(perfil), erroresFrecuentes, vocabularioPendiente, ...destacadas, racha });
  });

  router.get("/:id/progreso", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const { zona, desde } = validar(esquemaProgreso, req.query);
    res.json(await progresoDePerfil(pool, perfil.id, zona, new Date(), desde ?? null));
  });

  router.get("/:id/curriculo", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    res.json({ unidadActualId: perfil.unidad_actual_id, unidades: await listarCurriculo(pool, perfil) });
  });

  router.put("/:id/unidad-actual", async (req, res) => {
    const usuario = usuarioDe(req);
    const perfilId = idDeRuta(req.params.id, errorPerfilNoEncontrado);
    const { unidadId } = validar(esquemaUnidadActual, req.body);
    res.json({ perfil: aPerfil(await elegirUnidad(pool, usuario.id, perfilId, unidadId)) });
  });

  // «Recordármelo en una semana» (ADR 0015).
  router.post("/:id/reevaluacion/posponer", async (req, res) => {
    const usuario = usuarioDe(req);
    const perfilId = idDeRuta(req.params.id, errorPerfilNoEncontrado);
    res.json({ perfil: aPerfil(await posponerReevaluacion(pool, usuario.id, perfilId, reglas())) });
  });

  router.get("/:id/sesiones", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    res.json({ sesiones: await listarSesiones(pool, perfil.id) });
  });

  router.get("/:id/errores", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const { estado } = validar(esquemaFiltroErrores, req.query);
    res.json({ errores: await listarErrores(pool, perfil.id, estado) });
  });

  router.get("/:id/evaluaciones", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    res.json({ evaluaciones: await listarEvaluaciones(pool, perfil.id) });
  });

  router.get("/:id/tarjetas/pendientes", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const { limite } = validar(esquemaPendientes, req.query);
    res.json(await listarPendientes(pool, perfil.id, new Date(), limite));
  });

  router.get("/:id/tarjetas", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const consulta = validar(esquemaListaTarjetas, req.query);
    const { tarjetas, total } = await listarTarjetas(pool, perfil.id, consulta);
    res.json({ tarjetas, total, pagina: consulta.pagina, porPagina: consulta.porPagina });
  });

  return router;
}
