/**
 * `/api/perfiles`: los perfiles de idioma del usuario, su detalle, sus sesiones, errores y evaluaciones
 * (docs/API.md). Crear un perfil abre también la evaluación inicial.
 */
import { ESTADOS_ERROR, MODOS } from "@nucleo/tipos";
import express, { type Router } from "express";
import { z } from "zod";
import { requiereSesion, usuarioDe } from "../auth.js";
import { enTransaccion } from "../db.js";
import { validar } from "../errores.js";
import {
  aPerfil,
  buscarPerfil,
  contarVocabularioPendiente,
  crearPerfil,
  errorPerfilNoEncontrado,
  listarErrores,
  listarEvaluaciones,
  listarPerfiles,
} from "../servicios/perfiles.js";
import { abrirSesion, type Dependencias, listarSesiones, sesionesDestacadas } from "../servicios/sesiones.js";
import { idDeRuta } from "./comun.js";

const esquemaCrear = z.object({
  idioma: z.string({ error: "Elige un idioma." }).trim().toLowerCase().regex(/^[a-z]{2,3}$/, "Elige un idioma de la lista."),
  modo: z.enum(MODOS, { error: "El modo debe ser «perfeccionamiento» o «desde_cero»." }).optional(),
});

const esquemaFiltroErrores = z.object({
  estado: z.enum(ESTADOS_ERROR, { error: "El estado debe ser «activo» o «superado»." }).optional(),
});

/** Máximo de errores frecuentes en el detalle del perfil. */
const ERRORES_FRECUENTES = 5;

export function crearRutasPerfiles(deps: Dependencias): Router {
  const { pool } = deps;
  const router = express.Router();
  router.use(requiereSesion(pool));

  const perfilDe = (usuarioId: string, id: unknown) => buscarPerfil(pool, usuarioId, idDeRuta(id, errorPerfilNoEncontrado));

  router.get("/", async (req, res) => {
    res.json({ perfiles: await listarPerfiles(pool, usuarioDe(req).id) });
  });

  router.post("/", async (req, res) => {
    const usuario = usuarioDe(req);
    const { idioma, modo } = validar(esquemaCrear, req.body);
    const perfil = await enTransaccion(pool, (cliente) => crearPerfil(cliente, usuario.id, idioma, modo));
    // Fuera de la transacción: el saludo de la evaluación llama a la IA. Si falla, el perfil queda creado y la
    // evaluación se puede abrir después con POST /api/sesiones.
    const { sesion, mensajes } = await abrirSesion(deps, usuario, perfil.id, "evaluacion");
    res.status(201).json({ perfil: aPerfil(perfil), sesion, mensajes });
  });

  router.get("/:id", async (req, res) => {
    const perfil = await perfilDe(usuarioDe(req).id, req.params.id);
    const [erroresFrecuentes, vocabularioPendiente, destacadas] = await Promise.all([
      listarErrores(pool, perfil.id, "activo", ERRORES_FRECUENTES),
      contarVocabularioPendiente(pool, perfil.id),
      sesionesDestacadas(pool, perfil.id),
    ]);
    res.json({ perfil: aPerfil(perfil), erroresFrecuentes, vocabularioPendiente, ...destacadas });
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

  return router;
}
