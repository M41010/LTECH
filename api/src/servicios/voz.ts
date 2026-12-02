/**
 * Consultas de las rutas de voz (ADR 0013): de qué idioma es una sesión del usuario y qué dijo el tutor en un mensaje.
 * Como en el resto, una sesión o un mensaje ajenos son, para quien pregunta, que no existen (404).
 */
import { CIFRADAS } from "../cifrado.js";
import { ErrorApi } from "../errores.js";
import type { Consultor } from "./perfiles.js";

export const errorSesionNoEncontrada = () =>
  new ErrorApi(404, "no_encontrado", "No existe esa sesión. Puede que se haya borrado: vuelve al inicio.");

export const errorMensajeNoEncontrado = () =>
  new ErrorApi(404, "no_encontrado", "No existe ese mensaje del tutor en esta sesión. Recarga la página y vuelve a intentarlo.");

/** El idioma del perfil de la sesión, que tiene que ser del usuario y estar en curso (para transcribir). */
export async function idiomaDeSesionAbierta(db: Consultor, usuarioId: string, sesionId: string): Promise<string> {
  const { rows } = await db.query<{ estado: string; idioma_codigo: string }>(
    `SELECT s.estado, p.idioma_codigo FROM sesiones s JOIN perfiles_idioma p ON p.id = s.perfil_id
     WHERE s.id = $1 AND p.usuario_id = $2`,
    [sesionId, usuarioId],
  );
  const fila = rows[0];
  if (!fila) throw errorSesionNoEncontrada();
  if (fila.estado !== "en_curso") {
    throw new ErrorApi(409, "sesion_cerrada", "Esta sesión ya ha terminado. Empieza una nueva para seguir practicando.");
  }
  return fila.idioma_codigo;
}

/** El texto de un mensaje del tutor de una sesión del usuario (abierta o no) y el idioma del perfil. */
export async function mensajeDelTutor(
  db: Consultor,
  usuarioId: string,
  sesionId: string,
  mensajeId: string,
): Promise<{ contenido: string; idioma: string }> {
  const { rows } = await db.query<{ id: string; contenido: string; idioma_codigo: string }>(
    `SELECT m.id, m.contenido, p.idioma_codigo FROM mensajes_sesion m
       JOIN sesiones s ON s.id = m.sesion_id
       JOIN perfiles_idioma p ON p.id = s.perfil_id
     WHERE m.id = $1 AND s.id = $2 AND p.usuario_id = $3 AND m.rol = 'tutor'`,
    [mensajeId, sesionId, usuarioId],
  );
  const fila = rows[0];
  if (!fila) throw errorMensajeNoEncontrado();
  return { contenido: CIFRADAS.mensaje.descifrar(fila.id, fila.contenido), idioma: fila.idioma_codigo };
}
