/**
 * Crea una invitación desde la consola, sin la web (ADR 0016): para la primera cuenta con TOKEN_PRIMERA_CUENTA, o si
 * la web no está a mano. Escribe el enlace para registrarse; el token no se guarda en ningún sitio más (solo su hash).
 *
 *   node scripts/crear-invitacion.mjs [--correo ana@ejemplo.com] [--dias 7] [--url https://ltech.ejemplo]
 *
 * Desde la raíz, ese script lo ejecuta dentro del contenedor `api` (`node dist/crear-invitacion.js`, o con tsx en
 * desarrollo). Necesita DATABASE_URL (la del contenedor) y que la API haya arrancado al menos una vez (migraciones).
 */
import { crearPool } from "../db.js";
import { ErrorApi } from "../errores.js";
import { crearInvitacion } from "../servicios/invitaciones.js";
import { AYUDA, leerOpciones } from "./opciones-invitacion.js";

async function principal(): Promise<void> {
  const opciones = leerOpciones(process.argv.slice(2), process.env);
  if ("ayuda" in opciones) {
    console.log(AYUDA);
    return;
  }
  const urlBaseDatos = process.env.DATABASE_URL;
  if (!urlBaseDatos) throw new Error("Falta DATABASE_URL. Ejecútalo dentro del contenedor api: node scripts/crear-invitacion.mjs");
  const pool = crearPool(urlBaseDatos);
  try {
    const { invitacion, token } = await crearInvitacion(pool, { creadaPor: null, correo: opciones.correo, dias: opciones.dias });
    console.log(`Invitación creada${invitacion.correo ? ` para ${invitacion.correo}` : ""}; caduca el ${invitacion.caducaEn}.`);
    console.log("Enlace para registrarse (solo se enseña ahora; mándalo por un canal privado):");
    console.log(`${opciones.url}/registro?invitacion=${token}`);
  } catch (error) {
    if ((error as { code?: unknown }).code === "42P01") {
      throw new Error("La base de datos aún no tiene la tabla de invitaciones: arranca la API una vez (aplica las migraciones) y repite.", { cause: error });
    }
    throw error;
  } finally {
    await pool.end();
  }
}

principal().catch((error: unknown) => {
  console.error(error instanceof ErrorApi || error instanceof Error ? error.message : error);
  process.exit(1);
});
