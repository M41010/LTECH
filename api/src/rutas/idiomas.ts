/**
 * `/api/idiomas`: los idiomas activos con sus categorías de error (las generales primero, luego las propias).
 */
import express, { type Router } from "express";
import { requiereSesion } from "../auth.js";
import type { Pool } from "../db.js";

type CategoriaError = { clave: string; nombre: string; descripcion: string };
type Idioma = {
  codigo: string;
  nombre: string;
  nombreNativo: string;
  modoPorDefecto: "perfeccionamiento" | "desde_cero";
  categoriasError: CategoriaError[];
};

export function crearRutasIdiomas(pool: Pool): Router {
  const router = express.Router();
  router.use(requiereSesion(pool));

  router.get("/", async (_req, res) => {
    const { rows } = await pool.query<Idioma>(
      `SELECT i.codigo, i.nombre, i.nombre_nativo AS "nombreNativo", i.modo_por_defecto AS "modoPorDefecto",
         COALESCE((
           SELECT json_agg(json_build_object('clave', c.clave, 'nombre', c.nombre, 'descripcion', c.descripcion)
                           ORDER BY c.idioma_codigo NULLS FIRST, c.id)
           FROM categorias_error c
           WHERE c.idioma_codigo IS NULL OR c.idioma_codigo = i.codigo
         ), '[]') AS "categoriasError"
       FROM idiomas i
       WHERE i.activo
       ORDER BY i.nombre`,
    );
    res.json({ idiomas: rows });
  });

  return router;
}
