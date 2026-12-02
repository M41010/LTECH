/**
 * «Exportar mis datos» (ADR 0016, derecho de acceso y portabilidad del RGPD): todo lo de una cuenta en un JSON
 * descifrado. Se escribe por partes (streaming): la cuenta, cada perfil con sus evaluaciones, errores, tarjetas y
 * progreso, y sus sesiones una a una con sus mensajes. Así una cuenta con años de sesiones no se carga entera en
 * memoria: cada vez solo hay una sesión.
 *
 * Solo lee filas que cuelgan del usuario de la sesión (`usuarios.id` → `perfiles_idioma.usuario_id` → …): nunca lo de
 * otra cuenta. No lleva hashes de contraseña ni de tokens.
 */
import { CIFRADAS } from "../cifrado.js";
import type { Consultor } from "./perfiles.js";

/** Versión del formato: cambia si cambia la forma del JSON. */
export const FORMATO_EXPORTACION = "ltech-exportacion/1";

/** Escribe un trozo de texto y espera si el destino va lleno; lanza si el cliente se ha ido. */
export type Escritor = (texto: string) => Promise<void>;

const iso = (fecha: Date | null): string | null => fecha?.toISOString() ?? null;
const descifrarONull = (valor: string | null, descifrar: (v: string) => string): string | null => (valor === null ? null : descifrar(valor));

/** Escribe `"clave": [ …elementos… ]` con un elemento cada vez. */
async function escribirLista<T>(escribir: Escritor, clave: string, elementos: Iterable<T> | AsyncIterable<T>, aJson: (e: T) => unknown): Promise<void> {
  await escribir(`${JSON.stringify(clave)}:[`);
  let primero = true;
  for await (const elemento of elementos) {
    await escribir(`${primero ? "" : ","}${JSON.stringify(aJson(elemento))}`);
    primero = false;
  }
  await escribir("]");
}

/** Escribe la exportación completa del usuario. `ahora` va en la cabecera del archivo. */
export async function exportarCuenta(db: Consultor, usuarioId: string, escribir: Escritor, ahora = new Date()): Promise<void> {
  const cuenta = await db.query<{ id: string; correo: string; nombre: string; rol: string; creado_en: Date; ultimo_uso: Date | null }>(
    "SELECT id, correo, nombre, rol, creado_en, ultimo_uso FROM usuarios WHERE id = $1",
    [usuarioId],
  );
  const u = cuenta.rows[0];
  if (!u) throw new Error("La cuenta que se exporta no existe");

  await escribir(`{"formato":${JSON.stringify(FORMATO_EXPORTACION)},"exportadoEn":${JSON.stringify(ahora.toISOString())},`);
  await escribir(
    `"cuenta":${JSON.stringify({ id: u.id, correo: u.correo, nombre: u.nombre, rol: u.rol, creadaEn: iso(u.creado_en), ultimoUso: iso(u.ultimo_uso) })},`,
  );

  const accesos = await db.query<{ tipo: string; creada_en: Date; ultimo_uso: Date; caduca_en: Date }>(
    "SELECT tipo, creada_en, ultimo_uso, caduca_en FROM sesiones_auth WHERE usuario_id = $1 ORDER BY creada_en",
    [usuarioId],
  );
  await escribirLista(escribir, "sesionesAbiertas", accesos.rows, (f) => ({
    tipo: f.tipo,
    creadaEn: iso(f.creada_en),
    ultimoUso: iso(f.ultimo_uso),
    caducaEn: iso(f.caduca_en),
  }));
  await escribir(",");

  for (const [clave, tabla] of [["usoIA", "uso_ia"], ["usoVoz", "uso_voz"]] as const) {
    // `tabla` es una de estas dos constantes, nunca entrada del usuario.
    const uso = await db.query<{ dia: string; llamadas: number }>(
      `SELECT to_char(dia, 'YYYY-MM-DD') AS dia, llamadas FROM ${tabla} WHERE usuario_id = $1 ORDER BY dia`,
      [usuarioId],
    );
    await escribirLista(escribir, clave, uso.rows, (f) => ({ dia: f.dia, llamadas: f.llamadas }));
    await escribir(",");
  }

  const perfiles = await db.query<{ id: string }>("SELECT id FROM perfiles_idioma WHERE usuario_id = $1 ORDER BY creado_en", [usuarioId]);
  await escribir(`"perfiles":[`);
  for (const [i, { id }] of perfiles.rows.entries()) {
    if (i > 0) await escribir(",");
    await exportarPerfil(db, id, escribir);
  }
  await escribir("]}");
}

async function exportarPerfil(db: Consultor, perfilId: string, escribir: Escritor): Promise<void> {
  const { rows } = await db.query<{
    id: string; idioma_codigo: string; modo: string; niveles: Record<string, string | null>;
    unidad_actual: string | null; fecha_ultima_evaluacion: Date | null; reevaluacion_pospuesta_hasta: Date | null; creado_en: Date;
  }>(
    `SELECT p.id, p.idioma_codigo, p.modo,
       json_build_object('comprension_oral', p.nivel_comprension_oral, 'expresion_oral', p.nivel_expresion_oral,
         'lectura', p.nivel_lectura, 'escritura', p.nivel_escritura, 'gramatica', p.nivel_gramatica,
         'vocabulario', p.nivel_vocabulario) AS niveles,
       (SELECT clave FROM unidades_curriculo WHERE id = p.unidad_actual_id) AS unidad_actual,
       p.fecha_ultima_evaluacion, p.reevaluacion_pospuesta_hasta, p.creado_en
     FROM perfiles_idioma p WHERE p.id = $1`,
    [perfilId],
  );
  const p = rows[0];
  if (!p) return;
  const cabecera = {
    id: p.id,
    idioma: p.idioma_codigo,
    modo: p.modo,
    niveles: p.niveles,
    unidadActual: p.unidad_actual,
    fechaUltimaEvaluacion: iso(p.fecha_ultima_evaluacion),
    reevaluacionPospuestaHasta: iso(p.reevaluacion_pospuesta_hasta),
    creadoEn: iso(p.creado_en),
  };
  // El objeto del perfil sin la llave final, para seguir añadiendo listas.
  await escribir(`${JSON.stringify(cabecera).slice(0, -1)},`);

  const progreso = await db.query<{ unidad: string; nivel: string; estado: string; actualizado_en: Date }>(
    `SELECT u.clave AS unidad, u.nivel, pc.estado, pc.actualizado_en
     FROM progreso_curriculo pc JOIN unidades_curriculo u ON u.id = pc.unidad_id
     WHERE pc.perfil_id = $1 ORDER BY u.nivel, u.orden`,
    [perfilId],
  );
  await escribirLista(escribir, "progresoCurriculo", progreso.rows, (f) => ({
    unidad: f.unidad, nivel: f.nivel, estado: f.estado, actualizadoEn: iso(f.actualizado_en),
  }));
  await escribir(",");

  const evaluaciones = await db.query<{
    id: string; sesion_id: string | null; tipo: string; niveles: unknown; niveles_anteriores: unknown;
    justificacion: string; comentario_cambios: string | null; modelo: string; version_prompt: string; creada_en: Date;
  }>(
    `SELECT id, sesion_id, tipo, niveles, niveles_anteriores, justificacion, comentario_cambios, modelo, version_prompt, creada_en
     FROM evaluaciones WHERE perfil_id = $1 ORDER BY creada_en`,
    [perfilId],
  );
  await escribirLista(escribir, "evaluaciones", evaluaciones.rows, (f) => ({
    id: f.id,
    sesionId: f.sesion_id,
    tipo: f.tipo,
    niveles: f.niveles,
    nivelesAnteriores: f.niveles_anteriores,
    justificacion: CIFRADAS.justificacion.descifrar(f.id, f.justificacion),
    comentarioCambios: descifrarONull(f.comentario_cambios, (v) => CIFRADAS.comentarioCambios.descifrar(f.id, v)),
    modelo: f.modelo,
    versionPrompt: f.version_prompt,
    creadaEn: iso(f.creada_en),
  }));
  await escribir(",");

  await exportarErrores(db, perfilId, escribir);
  await escribir(",");
  await exportarTarjetas(db, perfilId, escribir);
  await escribir(",");

  const sesiones = await db.query<{ id: string }>("SELECT id FROM sesiones WHERE perfil_id = $1 ORDER BY iniciada_en, id", [perfilId]);
  await escribirLista(escribir, "sesiones", leerSesiones(db, sesiones.rows.map((f) => f.id)), (s) => s);
  await escribir("}");
}

async function exportarErrores(db: Consultor, perfilId: string, escribir: Escritor): Promise<void> {
  const errores = await db.query<{
    id: string; categoria: string; clave_patron: string; dicho: string; correccion: string; explicacion: string;
    veces_visto: number; sesiones_sin_aparecer: number; primera_vez: Date; ultima_vez: Date; estado: string; superado_en: Date | null;
  }>(
    `SELECT e.id, c.clave AS categoria, e.clave_patron, e.dicho, e.correccion, e.explicacion, e.veces_visto,
       e.sesiones_sin_aparecer, e.primera_vez, e.ultima_vez, e.estado, e.superado_en
     FROM errores e JOIN categorias_error c ON c.id = e.categoria_id
     WHERE e.perfil_id = $1 ORDER BY e.primera_vez, e.id`,
    [perfilId],
  );
  const apariciones = await db.query<{
    id: string; error_id: string; sesion_id: string; dicho: string; correccion: string; explicacion: string | null; gravedad: string; creada_en: Date;
  }>(
    `SELECT a.id, a.error_id, a.sesion_id, a.dicho, a.correccion, a.explicacion, a.gravedad, a.creada_en
     FROM apariciones_error a JOIN errores e ON e.id = a.error_id
     WHERE e.perfil_id = $1 ORDER BY a.creada_en, a.id`,
    [perfilId],
  );
  const porError = Map.groupBy(apariciones.rows, (a) => a.error_id);
  await escribirLista(escribir, "errores", errores.rows, (f) => ({
    id: f.id,
    categoria: f.categoria,
    clavePatron: f.clave_patron,
    dicho: CIFRADAS.errorDicho.descifrar(f.id, f.dicho),
    correccion: CIFRADAS.errorCorreccion.descifrar(f.id, f.correccion),
    explicacion: CIFRADAS.errorExplicacion.descifrar(f.id, f.explicacion),
    vecesVisto: f.veces_visto,
    sesionesSinAparecer: f.sesiones_sin_aparecer,
    primeraVez: iso(f.primera_vez),
    ultimaVez: iso(f.ultima_vez),
    estado: f.estado,
    superadoEn: iso(f.superado_en),
    apariciones: (porError.get(f.id) ?? []).map((a) => ({
      sesionId: a.sesion_id,
      dicho: CIFRADAS.aparicionDicho.descifrar(a.id, a.dicho),
      correccion: CIFRADAS.aparicionCorreccion.descifrar(a.id, a.correccion),
      explicacion: descifrarONull(a.explicacion, (v) => CIFRADAS.aparicionExplicacion.descifrar(a.id, v)),
      gravedad: a.gravedad,
      creadaEn: iso(a.creada_en),
    })),
  }));
}

async function exportarTarjetas(db: Consultor, perfilId: string, escribir: Escritor): Promise<void> {
  const tarjetas = await db.query<{
    id: string; expresion: string; traduccion: string; ejemplo: string; sesion_origen_id: string | null; estado: string;
    estabilidad: number; dificultad: number; vence: Date; ultimo_repaso: Date | null; repeticiones: number; lapsos: number; creada_en: Date;
  }>(
    `SELECT id, expresion, traduccion, ejemplo, sesion_origen_id, estado, estabilidad, dificultad, vence, ultimo_repaso,
       repeticiones, lapsos, creada_en
     FROM tarjetas_vocabulario WHERE perfil_id = $1 ORDER BY creada_en, id`,
    [perfilId],
  );
  const repasos = await db.query<{
    tarjeta_id: string; nota: number; repasada_en: Date; estabilidad_antes: number; dificultad_antes: number; dias_transcurridos: number;
  }>(
    `SELECT r.tarjeta_id, r.nota, r.repasada_en, r.estabilidad_antes, r.dificultad_antes, r.dias_transcurridos
     FROM repasos_tarjeta r JOIN tarjetas_vocabulario t ON t.id = r.tarjeta_id
     WHERE t.perfil_id = $1 ORDER BY r.repasada_en, r.id`,
    [perfilId],
  );
  const porTarjeta = Map.groupBy(repasos.rows, (r) => r.tarjeta_id);
  await escribirLista(escribir, "tarjetas", tarjetas.rows, (f) => ({
    id: f.id,
    expresion: f.expresion,
    traduccion: f.traduccion,
    ejemplo: CIFRADAS.tarjetaEjemplo.descifrar(f.id, f.ejemplo),
    sesionOrigenId: f.sesion_origen_id,
    estado: f.estado,
    estabilidad: f.estabilidad,
    dificultad: f.dificultad,
    vence: iso(f.vence),
    ultimoRepaso: iso(f.ultimo_repaso),
    repeticiones: f.repeticiones,
    lapsos: f.lapsos,
    creadaEn: iso(f.creada_en),
    repasos: (porTarjeta.get(f.id) ?? []).map((r) => ({
      nota: r.nota,
      repasadaEn: iso(r.repasada_en),
      estabilidadAntes: r.estabilidad_antes,
      dificultadAntes: r.dificultad_antes,
      diasTranscurridos: r.dias_transcurridos,
    })),
  }));
}

/** Las sesiones de una en una, cada una con sus mensajes y su análisis: solo una en memoria cada vez. */
async function* leerSesiones(db: Consultor, ids: readonly string[]): AsyncGenerator<unknown> {
  for (const id of ids) {
    const { rows } = await db.query<{
      id: string; tipo: string; estado: string; iniciada_en: Date; finalizada_en: Date | null; duracion_segundos: number | null;
      resumen: string | null; tarea_manana: string | null; prompt_sistema: string | null; unidad: string | null;
      modelo: string | null; version_prompt: string | null; version_prompt_leccion: string | null;
    }>(
      `SELECT s.id, s.tipo, s.estado, s.iniciada_en, s.finalizada_en, s.duracion_segundos, s.resumen, s.tarea_manana,
         s.prompt_sistema, (SELECT clave FROM unidades_curriculo WHERE id = s.unidad_id) AS unidad,
         s.modelo, s.version_prompt, s.version_prompt_leccion
       FROM sesiones s WHERE s.id = $1`,
      [id],
    );
    const s = rows[0];
    if (!s) continue; // Borrada mientras se exportaba.
    const mensajes = await db.query<{
      id: string; orden: number; rol: string; contenido: string; origen: string; palabras_dudosas: string | null; creado_en: Date;
    }>("SELECT id, orden, rol, contenido, origen, palabras_dudosas, creado_en FROM mensajes_sesion WHERE sesion_id = $1 ORDER BY orden", [id]);
    const analisis = await db.query<{ datos: string; modelo: string; version_prompt: string; creado_en: Date }>(
      "SELECT datos, modelo, version_prompt, creado_en FROM analisis_sesion WHERE sesion_id = $1",
      [id],
    );
    const a = analisis.rows[0];
    yield {
      id: s.id,
      tipo: s.tipo,
      estado: s.estado,
      iniciadaEn: iso(s.iniciada_en),
      finalizadaEn: iso(s.finalizada_en),
      duracionSegundos: s.duracion_segundos,
      unidad: s.unidad,
      resumen: descifrarONull(s.resumen, (v) => CIFRADAS.resumen.descifrar(s.id, v)),
      tareaManana: descifrarONull(s.tarea_manana, (v) => CIFRADAS.tareaManana.descifrar(s.id, v)),
      // Las instrucciones con las que se abrió la sesión: llevan ejemplos de lo que dijiste (ADR 0003).
      instruccionesDelTutor: descifrarONull(s.prompt_sistema, (v) => CIFRADAS.promptSistema.descifrar(s.id, v)),
      modelo: s.modelo,
      versionPrompt: s.version_prompt,
      versionPromptLeccion: s.version_prompt_leccion,
      mensajes: mensajes.rows.map((m) => ({
        orden: m.orden,
        rol: m.rol,
        contenido: CIFRADAS.mensaje.descifrar(m.id, m.contenido),
        origen: m.origen,
        palabrasDudosas: m.palabras_dudosas === null ? null : (JSON.parse(CIFRADAS.palabrasDudosas.descifrar(m.id, m.palabras_dudosas)) as unknown),
        creadoEn: iso(m.creado_en),
      })),
      analisis: a
        ? {
            datos: JSON.parse(CIFRADAS.analisis.descifrar(s.id, a.datos)) as unknown,
            modelo: a.modelo,
            versionPrompt: a.version_prompt,
            creadoEn: iso(a.creado_en),
          }
        : null,
    };
  }
}
