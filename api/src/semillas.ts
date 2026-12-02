/**
 * Idiomas como datos (ADR 0007): `datos/idiomas/<codigo>.json` (idioma, categorías de error propias y unidades
 * del currículo) y `datos/categorias-generales.json` (categorías válidas para cualquier idioma).
 *
 * Se validan con zod y se cargan al arrancar con un upsert idempotente. No se borra nada: una categoría o una
 * unidad puede tener datos de usuarios colgando. Para retirar un idioma, `"activo": false`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { enTransaccion, type Pool } from "./db.js";

export const NIVELES_MCER = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const MODOS = ["perfeccionamiento", "desde_cero"] as const;

const DIRECTORIO_DATOS = new URL("../datos/", import.meta.url);

const clave = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "solo minúsculas, números y guiones (p. ej. «phrasal-verbs»)");
const texto = (max: number) => z.string().trim().min(1, "no puede estar vacío").max(max, `como mucho ${max} caracteres`);
const listaTextos = z.array(texto(500)).min(1, "al menos un elemento");

/** Claves repetidas en una lista: se añade un error en la posición de la repetida. */
function sinClavesRepetidas<T extends { clave: string }>(lista: T[], ctx: z.RefinementCtx): void {
  const vistas = new Set<string>();
  lista.forEach((elemento, i) => {
    if (vistas.has(elemento.clave)) {
      ctx.addIssue({ code: "custom", path: [i, "clave"], message: `clave repetida: «${elemento.clave}»` });
    }
    vistas.add(elemento.clave);
  });
}

export const esquemaCategoria = z.strictObject({
  clave,
  nombre: texto(80),
  descripcion: texto(400),
});

const listaCategorias = z.array(esquemaCategoria).min(1).superRefine(sinClavesRepetidas);

export const esquemaUnidad = z.strictObject({
  clave,
  nivel: z.enum(NIVELES_MCER),
  titulo: texto(120),
  objetivos: listaTextos,
  contenido: z.strictObject({
    vocabulario: listaTextos,
    gramatica: listaTextos.optional(),
    funciones: listaTextos.optional(),
    situaciones: listaTextos.optional(),
    expresiones: listaTextos.optional(),
  }),
});

const proporcion = z.number().min(0, "entre 0 y 1").max(1, "entre 0 y 1");

export const esquemaIdioma = z.strictObject({
  codigo: z.string().regex(/^[a-z]{2,3}$/, "código ISO 639 en minúsculas (p. ej. «en»)"),
  nombre: texto(60),
  nombreNativo: texto(60),
  modoPorDefecto: z.enum(MODOS),
  activo: z.boolean(),
  config: z.strictObject({
    /** Qué parte de las explicaciones del tutor va en español, según el nivel del alumno. */
    explicacionesEnEspanol: z.strictObject({
      A1: proporcion, A2: proporcion, B1: proporcion, B2: proporcion, C1: proporcion, C2: proporcion,
    }),
  }),
  categoriasError: listaCategorias,
  unidades: z.array(esquemaUnidad).min(1).superRefine(sinClavesRepetidas),
});

export const esquemaCategoriasGenerales = z.strictObject({ categoriasError: listaCategorias });

export type DatosIdioma = z.infer<typeof esquemaIdioma>;
export type Categoria = z.infer<typeof esquemaCategoria>;
export type Semillas = { idiomas: DatosIdioma[]; categoriasGenerales: Categoria[] };

function validarArchivo<T extends z.ZodType>(esquema: T, contenido: string, nombre: string): z.infer<T> {
  let json: unknown;
  try {
    json = JSON.parse(contenido);
  } catch (error) {
    throw new Error(`${nombre}: no es JSON válido (${(error as Error).message})`, { cause: error });
  }
  const resultado = esquema.safeParse(json);
  if (!resultado.success) {
    const lineas = resultado.error.issues.slice(0, 10).map((i) => `  - ${i.path.join(".") || "(raíz)"}: ${i.message}`);
    throw new Error(`${nombre} no es válido:\n${lineas.join("\n")}`);
  }
  return resultado.data;
}

/** Valida el JSON de un idioma. `nombreArchivo` debe coincidir con su código (`en.json` → `"en"`). */
export function validarIdioma(contenido: string, nombreArchivo: string): DatosIdioma {
  const idioma = validarArchivo(esquemaIdioma, contenido, nombreArchivo);
  if (`${idioma.codigo}.json` !== nombreArchivo) {
    throw new Error(`${nombreArchivo}: el código «${idioma.codigo}» no coincide con el nombre del archivo`);
  }
  return idioma;
}

/** Lee y valida todas las semillas. Lanza un error que dice qué archivo y qué campo fallan. */
export function leerSemillas(directorio: URL = DIRECTORIO_DATOS): Semillas {
  const dirIdiomas = new URL("idiomas/", directorio);
  const archivos = readdirSync(dirIdiomas).filter((a) => a.endsWith(".json")).sort();
  if (archivos.length === 0) throw new Error("No hay ningún idioma en datos/idiomas/");
  const idiomas = archivos.map((a) => validarIdioma(readFileSync(new URL(a, dirIdiomas), "utf8"), a));
  const generales = validarArchivo(
    esquemaCategoriasGenerales,
    readFileSync(new URL("categorias-generales.json", directorio), "utf8"),
    "categorias-generales.json",
  );
  return { idiomas, categoriasGenerales: generales.categoriasError };
}

/** Upsert idempotente de idiomas, categorías y unidades en una transacción. */
export async function cargarSemillas(pool: Pool, semillas: Semillas = leerSemillas()): Promise<void> {
  await enTransaccion(pool, async (cliente) => {
    const upsertCategoria = (idioma: string | null, c: Categoria) =>
      cliente.query(
        `INSERT INTO categorias_error (idioma_codigo, clave, nombre, descripcion) VALUES ($1, $2, $3, $4)
         ON CONFLICT (idioma_codigo, clave) DO UPDATE SET nombre = EXCLUDED.nombre, descripcion = EXCLUDED.descripcion`,
        [idioma, c.clave, c.nombre, c.descripcion],
      );

    for (const c of semillas.categoriasGenerales) await upsertCategoria(null, c);

    for (const idioma of semillas.idiomas) {
      await cliente.query(
        `INSERT INTO idiomas (codigo, nombre, nombre_nativo, modo_por_defecto, activo, config)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (codigo) DO UPDATE SET
           nombre = EXCLUDED.nombre, nombre_nativo = EXCLUDED.nombre_nativo,
           modo_por_defecto = EXCLUDED.modo_por_defecto, activo = EXCLUDED.activo, config = EXCLUDED.config,
           actualizado_en = CASE
             WHEN (idiomas.nombre, idiomas.nombre_nativo, idiomas.modo_por_defecto, idiomas.activo, idiomas.config)
               IS DISTINCT FROM (EXCLUDED.nombre, EXCLUDED.nombre_nativo, EXCLUDED.modo_por_defecto, EXCLUDED.activo, EXCLUDED.config)
             THEN now() ELSE idiomas.actualizado_en END`,
        [idioma.codigo, idioma.nombre, idioma.nombreNativo, idioma.modoPorDefecto, idioma.activo, JSON.stringify(idioma.config)],
      );
      for (const c of idioma.categoriasError) await upsertCategoria(idioma.codigo, c);
      for (const [i, u] of idioma.unidades.entries()) {
        await cliente.query(
          `INSERT INTO unidades_curriculo (idioma_codigo, nivel, orden, clave, titulo, objetivos, contenido)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (idioma_codigo, clave) DO UPDATE SET
             nivel = EXCLUDED.nivel, orden = EXCLUDED.orden, titulo = EXCLUDED.titulo,
             objetivos = EXCLUDED.objetivos, contenido = EXCLUDED.contenido`,
          [idioma.codigo, u.nivel, i + 1, u.clave, u.titulo, JSON.stringify(u.objetivos), JSON.stringify(u.contenido)],
        );
      }
    }
  });
}
