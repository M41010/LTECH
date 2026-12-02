/**
 * `/api/admin`: lo que hace quien administra LTECH (ADR 0016). Solo cuentas con rol `admin`; cualquier otra recibe
 * `403 solo_admin`. Invitaciones (crear, listar, anular) y la lista de cuentas con su alta y su último uso. Nada más:
 * ningún endpoint de aquí lee perfiles, sesiones, mensajes, errores ni tarjetas de nadie.
 */
import type { CuentaAdmin, Rol } from "@nucleo/tipos";
import express, { type Router } from "express";
import { z } from "zod";
import { requiereAdmin, requiereSesion, usuarioDe } from "../auth.js";
import type { Pool } from "../db.js";
import { validar } from "../errores.js";
import { registrarSeguridad } from "../registro.js";
import {
  crearInvitacion,
  DIAS_INVITACION_MAXIMOS,
  DIAS_INVITACION_POR_DEFECTO,
  errorInvitacionNoEncontrada,
  listarInvitaciones,
  revocarInvitacion,
} from "../servicios/invitaciones.js";
import { idDeRuta } from "./comun.js";

const esquemaInvitacion = z.object({
  // Vacío o null: para cualquier correo.
  correo: z
    .union([z.null(), z.literal(""), z.string().trim().toLowerCase().max(254, "El correo es demasiado largo.").pipe(z.email({ error: "Escribe un correo válido, como nombre@ejemplo.com." }))])
    .optional()
    .transform((v) => (v ? v : null)),
  dias: z
    .number({ error: `Los días deben ser un número de 1 a ${DIAS_INVITACION_MAXIMOS}.` })
    .int(`Los días deben ser un número entero de 1 a ${DIAS_INVITACION_MAXIMOS}.`)
    .min(1, `Los días deben ser un número de 1 a ${DIAS_INVITACION_MAXIMOS}.`)
    .max(DIAS_INVITACION_MAXIMOS, `Una invitación dura como mucho ${DIAS_INVITACION_MAXIMOS} días.`)
    .default(DIAS_INVITACION_POR_DEFECTO),
});

type FilaCuenta = { id: string; correo: string; nombre: string; rol: Rol; creado_en: Date; ultimo_uso: Date | null };

export function crearRutasAdmin(pool: Pool): Router {
  const router = express.Router();
  router.use(requiereSesion(pool), requiereAdmin);

  router.get("/invitaciones", async (_req, res) => {
    res.json({ invitaciones: await listarInvitaciones(pool) });
  });

  /** El token solo va en esta respuesta: la base de datos guarda su hash. */
  router.post("/invitaciones", async (req, res) => {
    const usuario = usuarioDe(req);
    const { correo, dias } = validar(esquemaInvitacion, req.body ?? {});
    const { invitacion, token } = await crearInvitacion(pool, { creadaPor: usuario.id, correo, dias });
    registrarSeguridad("invitacion_creada", { usuario: usuario.id, invitacion: invitacion.id, atada: correo !== null, dias });
    res.status(201).json({ invitacion, token });
  });

  router.delete("/invitaciones/:id", async (req, res) => {
    const id = idDeRuta(req.params.id, errorInvitacionNoEncontrada);
    await revocarInvitacion(pool, id);
    registrarSeguridad("invitacion_revocada", { usuario: usuarioDe(req).id, invitacion: id });
    res.status(204).end();
  });

  /** Quién tiene cuenta, desde cuándo y cuándo la usó por última vez. Sin contenido. */
  router.get("/usuarios", async (_req, res) => {
    const { rows } = await pool.query<FilaCuenta>(
      "SELECT id, correo, nombre, rol, creado_en, ultimo_uso FROM usuarios ORDER BY creado_en, id",
    );
    const usuarios: CuentaAdmin[] = rows.map((f) => ({
      id: f.id,
      correo: f.correo,
      nombre: f.nombre,
      rol: f.rol,
      creadoEn: f.creado_en.toISOString(),
      ultimoUso: f.ultimo_uso?.toISOString() ?? null,
    }));
    res.json({ usuarios });
  });

  return router;
}
