/**
 * Aislamiento entre cuentas (ADR 0016), con PostgreSQL real, la IA falsa y un servicio de voz falso: ninguna cuenta
 * ve, cambia ni borra lo de otra por ningún endpoint (perfiles, progreso, currículo, reevaluación, sesiones, mensajes,
 * voz, tarjetas, exportación), ni con la cookie de la web ni con el `Bearer` de la app. El admin tampoco: su rol solo le
 * abre `/api/admin`, que no lee contenido. Lo ajeno responde 404, igual que lo que no existe. Si no hay
 * TEST_DATABASE_URL, se salta.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Mensaje, Perfil, Sesion, TarjetaVocabulario } from "@nucleo/tipos";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { cookieDe, levantar, ORIGEN, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { levantarVozFalsa, OGG_FALSO, type ServidorVozFalso } from "./pruebas/voz.js";
import { cargarSemillas } from "./semillas.js";
import { crearServicioVoz } from "./voz/servicio.js";

process.env.LTECH_SIN_REGISTRO = "1";

const ANA = { correo: "ana@ejemplo.test", nombre: "Ana", contrasena: "caballo-correcto-pila-grapa" };
const BRUNO = { correo: "bruno@ejemplo.test", nombre: "Bruno", contrasena: "verde-tren-lluvia-sol-mar" };

async function json<T>(r: Response, estado = 200): Promise<T> {
  const texto = await r.text();
  assert.equal(r.status, estado, texto);
  return JSON.parse(texto) as T;
}

/** Lo que tiene cada cuenta: un perfil evaluado, una conversación analizada y otra en curso, tarjetas y errores. */
type Datos = {
  perfil: Perfil;
  analizada: string;
  enCurso: Sesion;
  mensajeTutor: Mensaje;
  tarjeta: TarjetaVocabulario;
  unidadId: string;
};

/** Una petición como la haría la cuenta: con su cookie (web) o con su `Bearer` (app, sin Origin ni cookies). */
type Credencial = { cookie: string } | { bearer: string };

describe("aislamiento entre cuentas (ADR 0016)", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let voz: ServidorVozFalso;
  let ana: string;
  let bruno: string;
  let brunoApp: string;
  let datosAna: Datos;
  let datosBruno: Datos;

  const pedir = (cred: Credencial, ruta: string, { metodo = "GET", cuerpo, audio }: { metodo?: string; cuerpo?: unknown; audio?: Buffer } = {}) => {
    if ("cookie" in cred) {
      if (audio) {
        return fetch(`${api.url}${ruta}`, { method: metodo, headers: { cookie: cred.cookie, origin: ORIGEN, "content-type": "audio/ogg" }, body: audio });
      }
      return api.pedir(ruta, { metodo, cuerpo, cookie: cred.cookie });
    }
    const cabeceras: Record<string, string> = { authorization: `Bearer ${cred.bearer}` };
    if (audio) cabeceras["content-type"] = "audio/ogg";
    else if (cuerpo !== undefined) cabeceras["content-type"] = "application/json";
    return fetch(`${api.url}${ruta}`, { method: metodo, headers: cabeceras, body: audio ?? (cuerpo === undefined ? undefined : JSON.stringify(cuerpo)) });
  };

  async function crearDatos(cookie: string): Promise<Datos> {
    const cred = { cookie };
    const { perfil, sesion } = await json<{ perfil: Perfil; sesion: Sesion }>(await pedir(cred, "/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" } }), 201);
    const turno = async (id: string, contenido: string) => {
      const r = await pedir(cred, `/api/sesiones/${id}/mensajes`, { metodo: "POST", cuerpo: { contenido } });
      assert.equal(r.status, 200);
      await r.text();
    };
    await turno(sesion.id, "I am living here since two years.");
    await json(await pedir(cred, `/api/sesiones/${sesion.id}/finalizar`, { metodo: "POST" }));
    const conversacion = await json<{ sesion: Sesion }>(await pedir(cred, "/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "conversacion" } }), 201);
    await turno(conversacion.sesion.id, "Yesterday I have went to the cinema.");
    await json(await pedir(cred, `/api/sesiones/${conversacion.sesion.id}/finalizar`, { metodo: "POST" }));
    const enCurso = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(
      await pedir(cred, "/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "conversacion" } }),
      201,
    );
    const mensajeTutor = enCurso.mensajes.find((m) => m.rol === "tutor");
    assert.ok(mensajeTutor);
    const { tarjetas } = await json<{ tarjetas: TarjetaVocabulario[] }>(await pedir(cred, `/api/perfiles/${perfil.id}/tarjetas`));
    assert.ok(tarjetas[0]);
    const { unidades } = await json<{ unidades: { id: string }[] }>(await pedir(cred, `/api/perfiles/${perfil.id}/curriculo`));
    assert.ok(unidades[1]);
    // La reevaluación ya toca: así «posponer» daría 200 a su dueño (y el 404 de otro no es un 409 disfrazado).
    await pool.query("UPDATE perfiles_idioma SET fecha_ultima_evaluacion = now() - interval '60 days' WHERE id = $1", [perfil.id]);
    return { perfil, analizada: conversacion.sesion.id, enCurso: enCurso.sesion, mensajeTutor, tarjeta: tarjetas[0], unidadId: unidades[1].id };
  }

  /** Todas las rutas que tocan algo de `d`, con lo que hace falta para que a su dueño le valgan. */
  const rutasDe = (d: Datos): [string, string, { cuerpo?: unknown; audio?: Buffer }?][] => [
    ["GET", `/api/perfiles/${d.perfil.id}`],
    ["GET", `/api/perfiles/${d.perfil.id}/progreso`],
    ["GET", `/api/perfiles/${d.perfil.id}/curriculo`],
    ["GET", `/api/perfiles/${d.perfil.id}/sesiones`],
    ["GET", `/api/perfiles/${d.perfil.id}/errores`],
    ["GET", `/api/perfiles/${d.perfil.id}/evaluaciones`],
    ["GET", `/api/perfiles/${d.perfil.id}/tarjetas`],
    ["GET", `/api/perfiles/${d.perfil.id}/tarjetas/pendientes`],
    ["PUT", `/api/perfiles/${d.perfil.id}/unidad-actual`, { cuerpo: { unidadId: d.unidadId } }],
    ["POST", `/api/perfiles/${d.perfil.id}/reevaluacion/posponer`],
    ["POST", "/api/sesiones", { cuerpo: { perfilId: d.perfil.id, tipo: "conversacion" } }],
    ["GET", `/api/sesiones/${d.analizada}`],
    ["GET", `/api/sesiones/${d.enCurso.id}`],
    ["POST", `/api/sesiones/${d.enCurso.id}/mensajes`, { cuerpo: { contenido: "Hello?" } }],
    ["POST", `/api/sesiones/${d.enCurso.id}/transcripcion`, { audio: OGG_FALSO }],
    ["POST", `/api/sesiones/${d.enCurso.id}/mensajes/${d.mensajeTutor.id}/audio?parte=0`],
    ["POST", `/api/sesiones/${d.enCurso.id}/finalizar`],
    ["POST", `/api/tarjetas/${d.tarjeta.id}/repaso`, { cuerpo: { nota: 3 } }],
    ["DELETE", `/api/tarjetas/${d.tarjeta.id}`],
    // La última: borrar la sesión se lleva las tarjetas que salieron de ella y no se han repasado.
    ["DELETE", `/api/sesiones/${d.analizada}`],
  ];

  /** Una foto de lo que hay de un perfil en la base de datos, para ver que nada ha cambiado. */
  const foto = async (perfilId: string) =>
    (
      await pool.query(
        `SELECT p.unidad_actual_id, p.reevaluacion_pospuesta_hasta,
           (SELECT json_agg(json_build_object('id', s.id, 'estado', s.estado) ORDER BY s.id) FROM sesiones s WHERE s.perfil_id = p.id) AS sesiones,
           (SELECT count(*) FROM mensajes_sesion m JOIN sesiones s ON s.id = m.sesion_id WHERE s.perfil_id = p.id) AS mensajes,
           (SELECT json_agg(json_build_object('id', t.id, 'repeticiones', t.repeticiones) ORDER BY t.id) FROM tarjetas_vocabulario t WHERE t.perfil_id = p.id) AS tarjetas,
           (SELECT count(*) FROM errores e WHERE e.perfil_id = p.id) AS errores
         FROM perfiles_idioma p WHERE p.id = $1`,
        [perfilId],
      )
    ).rows[0] as unknown;

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    voz = await levantarVozFalsa();
    api = await levantar({
      pool,
      origenesPermitidos: [ORIGEN],
      registroAbierto: true,
      voz: crearServicioVoz(voz.url, { msCacheBien: 0, msCacheMal: 0 }),
    });
    // Ana es la primera: admin. Bruno, alumno.
    ana = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: ANA }));
    bruno = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: BRUNO }));
    const app = await fetch(`${api.url}/api/auth/entrar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...BRUNO, cliente: "movil" }),
    });
    brunoApp = (await json<{ token: string }>(app)).token;
    datosAna = await crearDatos(ana);
    datosBruno = await crearDatos(bruno);
  });
  after(async () => {
    await api.cerrar();
    await voz.cerrar();
    await pool.end();
  });

  it("a su dueño, cada ruta le responde (la prueba comprueba lo que dice comprobar)", async () => {
    // Solo las que no cambian nada: las demás se prueban al final, cuando ya no hacen falta los datos.
    for (const [metodo, ruta, extra] of rutasDe(datosAna).filter(([m]) => m === "GET")) {
      const r = await pedir({ cookie: ana }, ruta, { metodo, ...extra });
      assert.equal(r.status, 200, `${metodo} ${ruta}`);
      await r.arrayBuffer();
    }
  });

  for (const [quien, cred, ajenos] of [
    ["un alumno (web) con lo de la admin", () => ({ cookie: bruno }), () => datosAna],
    ["un alumno (app) con lo de la admin", () => ({ bearer: brunoApp }), () => datosAna],
    ["la admin con lo de un alumno", () => ({ cookie: ana }), () => datosBruno],
  ] as const) {
    it(`${quien}: 404 en todas las rutas y nada cambia`, async () => {
      const d = ajenos();
      const antes = await foto(d.perfil.id);
      const llamadasVoz = voz.peticiones.length;
      for (const [metodo, ruta, extra] of rutasDe(d)) {
        const r = await pedir(cred(), ruta, { metodo, ...extra });
        const cuerpo = await r.text();
        assert.equal(r.status, 404, `${metodo} ${ruta}: ${cuerpo}`);
        assert.equal((JSON.parse(cuerpo) as { error: { codigo: string } }).error.codigo, "no_encontrado", `${metodo} ${ruta}`);
      }
      assert.deepEqual(await foto(d.perfil.id), antes);
      assert.equal(voz.peticiones.length, llamadasVoz, "no se ha mandado nada al servicio de voz");
    });
  }

  it("las listas solo llevan lo propio", async () => {
    const deBruno = await json<{ perfiles: Perfil[] }>(await pedir({ bearer: brunoApp }, "/api/perfiles"));
    assert.deepEqual(deBruno.perfiles.map((p) => p.id), [datosBruno.perfil.id]);
    const deAna = await json<{ perfiles: Perfil[] }>(await pedir({ cookie: ana }, "/api/perfiles"));
    assert.deepEqual(deAna.perfiles.map((p) => p.id), [datosAna.perfil.id]);
  });

  it("la exportación de cada cuenta solo lleva lo suyo", async () => {
    for (const [cred, propio, ajeno] of [
      [{ cookie: ana }, datosAna, datosBruno],
      [{ bearer: brunoApp }, datosBruno, datosAna],
    ] as const) {
      const texto = await (await pedir(cred, "/api/cuenta/exportacion")).text();
      assert.ok(texto.includes(propio.perfil.id));
      for (const id of [ajeno.perfil.id, ajeno.analizada, ajeno.enCurso.id, ajeno.tarjeta.id, ajeno.mensajeTutor.id]) assert.ok(!texto.includes(id), id);
    }
  });

  it("el admin no tiene ninguna ruta para leer contenido: /api/admin solo da cuentas e invitaciones", async () => {
    const usuarios = await json<{ usuarios: Record<string, unknown>[] }>(await pedir({ cookie: ana }, "/api/admin/usuarios"));
    const texto = JSON.stringify(usuarios);
    for (const id of [datosBruno.perfil.id, datosBruno.analizada, datosBruno.tarjeta.id]) assert.ok(!texto.includes(id));
    for (const ruta of [`/api/admin/usuarios/${crypto.randomUUID()}`, `/api/admin/perfiles/${datosBruno.perfil.id}`, `/api/admin/sesiones/${datosBruno.analizada}`]) {
      assert.equal((await pedir({ cookie: ana }, ruta)).status, 404, ruta);
    }
    for (const ruta of ["/api/admin/usuarios", "/api/admin/invitaciones"]) {
      const r = await pedir({ bearer: brunoApp }, ruta);
      assert.equal(r.status, 403, ruta);
    }
  });

  it("al dueño, las rutas que cambian datos sí le valen (y por eso el 404 de los demás no es casualidad)", async () => {
    const esperado: Record<string, number> = { POST: 200, PUT: 200, DELETE: 204 };
    for (const [metodo, ruta, extra] of rutasDe(datosBruno).filter(([m]) => m !== "GET")) {
      const r = await pedir({ bearer: brunoApp }, ruta, { metodo, ...extra });
      await r.arrayBuffer();
      // Abrir sesión con una en curso la devuelve (200); finalizar tras un turno, 200.
      assert.ok(r.status === esperado[metodo] || r.status === 201, `${metodo} ${ruta}: ${r.status}`);
    }
  });

  it("una cuenta borrada pierde al instante sus sesiones (web y app) y lo suyo deja de existir para todos", async () => {
    const r = await pedir({ cookie: bruno }, "/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: BRUNO.contrasena } });
    assert.equal(r.status, 204);
    assert.equal((await pedir({ cookie: bruno }, "/api/perfiles")).status, 401);
    assert.equal((await pedir({ bearer: brunoApp }, "/api/perfiles")).status, 401);
    assert.equal((await pedir({ cookie: ana }, `/api/perfiles/${datosBruno.perfil.id}`)).status, 404);
    assert.equal((await pedir({ cookie: ana }, `/api/perfiles/${datosAna.perfil.id}`)).status, 200, "lo de Ana sigue");
  });
});
