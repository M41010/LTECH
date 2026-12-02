/**
 * `/api/tarjetas`: repasar una tarjeta de vocabulario y borrarla (docs/API.md). Las que tocan repasar y la
 * lista de un perfil están en `/api/perfiles/:id/tarjetas…`.
 */
import { NOTAS, type Nota } from "@nucleo/fsrs";
import express, { type Router } from "express";
import { z } from "zod";
import { requiereSesion, usuarioDe } from "../auth.js";
import type { Pool } from "../db.js";
import { validar } from "../errores.js";
import { borrarTarjeta, errorTarjetaNoEncontrada, repasarTarjeta } from "../servicios/tarjetas.js";
import { idDeRuta } from "./comun.js";

const MENSAJE_NOTA = "La nota debe ser 1 (otra vez), 2 (difícil), 3 (bien) o 4 (fácil).";

const esquemaRepaso = z.object({
  nota: z
    .number({ error: MENSAJE_NOTA })
    .refine((n): n is Nota => (NOTAS as readonly number[]).includes(n), MENSAJE_NOTA),
  venceVisto: z.iso.datetime({ offset: true, error: "«venceVisto» debe ser una fecha ISO 8601." }).optional(),
});

export function crearRutasTarjetas(pool: Pool): Router {
  const router = express.Router();
  router.use(requiereSesion(pool));

  router.post("/:id/repaso", async (req, res) => {
    const tarjetaId = idDeRuta(req.params.id, errorTarjetaNoEncontrada);
    const { nota, venceVisto } = validar(esquemaRepaso, req.body);
    res.json(await repasarTarjeta(pool, usuarioDe(req).id, tarjetaId, nota, venceVisto ? new Date(venceVisto) : undefined));
  });

  router.delete("/:id", async (req, res) => {
    await borrarTarjeta(pool, usuarioDe(req).id, idDeRuta(req.params.id, errorTarjetaNoEncontrada));
    res.status(204).end();
  });

  return router;
}
