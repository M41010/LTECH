/**
 * Varios usuarios (ADR 0016) con PostgreSQL real: roles, altas por invitación, TOKEN_PRIMERA_CUENTA, la migración que
 * hace admin a la cuenta que ya había, y la cuenta propia (nombre, contraseña, exportar y borrar). El aislamiento entre
 * cuentas está en `integracion-aislamiento.test.ts`. Si no hay TEST_DATABASE_URL, se salta.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { CuentaAdmin, Invitacion, Perfil, Sesion } from "@nucleo/tipos";
import { hashToken, type LimitadorIntentos } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, MIGRATIONS, type Pool } from "./db.js";
import { adelantarLimites, cookieDe, levantar, limitadorDePrueba, ORIGEN, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

const CONTRASENA = "caballo-correcto-pila-grapa";
const ANA = { correo: "ana@ejemplo.test", nombre: "Ana", contrasena: CONTRASENA };
const BRUNO = { correo: "bruno@ejemplo.test", nombre: "Bruno", contrasena: "verde-tren-lluvia-sol-mar" };
const CARLA = { correo: "carla@ejemplo.test", nombre: "Carla", contrasena: "nube-faro-cometa-trigo" };

type CuerpoError = { error: { codigo: string; mensaje: string; campos?: Record<string, string> } };
const errorDe = async (r: Response) => ((await r.json()) as CuerpoError).error;
async function json<T>(r: Response, estado = 200): Promise<T> {
  const texto = await r.text();
  assert.equal(r.status, estado, texto);
  return JSON.parse(texto) as T;
}

type Usuario = { id: string; correo: string; nombre: string; rol: string };
type Creada = { invitacion: Invitacion; token: string };

describe("cuentas: roles, invitaciones y la primera cuenta (ADR 0016)", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let ana = "";

  const registrar = (cuenta: object, extra: object = {}, servidor = api) =>
    servidor.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...cuenta, ...extra } });
  const invitar = async (cuerpo: object = {}, cookie = ana) =>
    json<Creada>(await api.pedir("/api/admin/invitaciones", { metodo: "POST", cuerpo, cookie }), 201);

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: false });
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("la primera cuenta es admin; después, sin invitación, registro_cerrado sin calcular nada", async () => {
    const r = await registrar(ANA);
    const { usuario } = await json<{ usuario: Usuario }>(r, 201);
    assert.equal(usuario.rol, "admin");
    ana = cookieDe(r);
    const yo = await json<{ usuario: Usuario }>(await api.pedir("/api/auth/yo", { cookie: ana }));
    assert.equal(yo.usuario.rol, "admin");

    const cerrado = await registrar(BRUNO);
    assert.equal(cerrado.status, 403);
    assert.equal((await errorDe(cerrado)).codigo, "registro_cerrado");
  });

  it("el admin crea una invitación: el token solo vuelve en la respuesta y en la base de datos va su hash", async () => {
    const { invitacion, token } = await invitar({ dias: 3 });
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(invitacion.estado, "pendiente");
    assert.equal(invitacion.correo, null);
    const dias = (Date.parse(invitacion.caducaEn) - Date.parse(invitacion.creadaEn)) / 86_400_000;
    assert.ok(Math.abs(dias - 3) < 0.01, String(dias));
    const { rows } = await pool.query<{ token_hash: string }>("SELECT token_hash FROM invitaciones WHERE id = $1", [invitacion.id]);
    assert.equal(rows[0]?.token_hash, hashToken(token));
    const lista = await json<{ invitaciones: Invitacion[] }>(await api.pedir("/api/admin/invitaciones", { cookie: ana }));
    assert.ok(lista.invitaciones.some((i) => i.id === invitacion.id));
    assert.ok(!JSON.stringify(lista).includes(token), "la lista no lleva tokens");

    // Por defecto, 7 días; y nunca más de 30.
    const porDefecto = await invitar();
    assert.ok(Math.abs((Date.parse(porDefecto.invitacion.caducaEn) - Date.parse(porDefecto.invitacion.creadaEn)) / 86_400_000 - 7) < 0.01);
    const larga = await api.pedir("/api/admin/invitaciones", { metodo: "POST", cuerpo: { dias: 31 }, cookie: ana });
    assert.equal(larga.status, 400);
    assert.ok((await errorDe(larga)).campos?.dias);
  });

  it("con la invitación se crea una cuenta alumno, y solo una vez", async () => {
    const { invitacion, token } = await invitar();
    const comprobada = await json<{ invitacion: { correo: string | null } }>(
      await api.pedir("/api/auth/invitacion", { metodo: "POST", cuerpo: { invitacion: token } }),
    );
    assert.equal(comprobada.invitacion.correo, null);

    const r = await registrar(BRUNO, { invitacion: token });
    const { usuario } = await json<{ usuario: Usuario }>(r, 201);
    assert.equal(usuario.rol, "alumno");
    const { rows } = await pool.query<{ usada_por: string; usada_en: Date }>("SELECT usada_por, usada_en FROM invitaciones WHERE id = $1", [invitacion.id]);
    assert.equal(rows[0]?.usada_por, usuario.id);

    const otraVez = await registrar(CARLA, { invitacion: token });
    assert.equal(otraVez.status, 403);
    const error = await errorDe(otraVez);
    assert.equal(error.codigo, "invitacion_no_valida");
    assert.match(error.mensaje, /ya se ha usado/);
    const lista = await json<{ invitaciones: Invitacion[] }>(await api.pedir("/api/admin/invitaciones", { cookie: ana }));
    const usada = lista.invitaciones.find((i) => i.id === invitacion.id);
    assert.equal(usada?.estado, "usada");
    assert.deepEqual(usada?.usadaPor, { id: usuario.id, nombre: "Bruno" });
  });

  it("dos altas a la vez con la misma invitación: solo una sale bien", async () => {
    const { token } = await invitar();
    const [a, b] = await Promise.all([
      registrar({ correo: "doble1@ejemplo.test", nombre: "Uno", contrasena: CONTRASENA }, { invitacion: token }),
      registrar({ correo: "doble2@ejemplo.test", nombre: "Dos", contrasena: CONTRASENA }, { invitacion: token }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 403]);
  });

  it("una invitación atada a un correo solo vale para ese correo", async () => {
    const { token } = await invitar({ correo: "  Carla@Ejemplo.test " });
    const comprobada = await json<{ invitacion: { correo: string } }>(
      await api.pedir("/api/auth/invitacion", { metodo: "POST", cuerpo: { invitacion: token } }),
    );
    assert.equal(comprobada.invitacion.correo, "carla@ejemplo.test");
    const otro = await registrar({ ...CARLA, correo: "intrusa@ejemplo.test" }, { invitacion: token });
    assert.equal(otro.status, 403);
    const error = await errorDe(otro);
    assert.equal(error.codigo, "invitacion_otro_correo");
    assert.ok(error.campos?.correo);
    await json(await registrar({ ...CARLA, correo: "CARLA@ejemplo.test" }, { invitacion: token }), 201);
    // Para un correo que ya tiene cuenta no hace falta invitación.
    const repetida = await api.pedir("/api/admin/invitaciones", { metodo: "POST", cuerpo: { correo: ANA.correo }, cookie: ana });
    assert.equal(repetida.status, 409);
  });

  it("caducada, anulada o inventada: invitacion_no_valida con el motivo", async () => {
    const caducada = await invitar();
    await pool.query("UPDATE invitaciones SET caduca_en = now() - interval '1 minute' WHERE id = $1", [caducada.invitacion.id]);
    const anulada = await invitar();
    assert.equal((await api.pedir(`/api/admin/invitaciones/${anulada.invitacion.id}`, { metodo: "DELETE", cookie: ana })).status, 204);
    // Anular dos veces no es un error; una usada no se puede anular; una que no existe, 404.
    assert.equal((await api.pedir(`/api/admin/invitaciones/${anulada.invitacion.id}`, { metodo: "DELETE", cookie: ana })).status, 204);
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM invitaciones WHERE usada_en IS NOT NULL LIMIT 1");
    const usada = await api.pedir(`/api/admin/invitaciones/${rows[0]?.id}`, { metodo: "DELETE", cookie: ana });
    assert.equal(usada.status, 409);
    assert.equal((await errorDe(usada)).codigo, "invitacion_usada");
    assert.equal((await api.pedir(`/api/admin/invitaciones/${crypto.randomUUID()}`, { metodo: "DELETE", cookie: ana })).status, 404);

    for (const [token, motivo] of [
      [caducada.token, /caducado/],
      [anulada.token, /anulado/],
      ["x".repeat(43), /no existe/],
      ["corto", /no existe/],
    ] as const) {
      const r = await registrar({ correo: "nadie@ejemplo.test", nombre: "Nadie", contrasena: CONTRASENA }, { invitacion: token });
      assert.equal(r.status, 403, token);
      const error = await errorDe(r);
      assert.equal(error.codigo, "invitacion_no_valida");
      assert.match(error.mensaje, motivo);
      const comprobar = await api.pedir("/api/auth/invitacion", { metodo: "POST", cuerpo: { invitacion: token } });
      assert.equal(comprobar.status, 403);
    }
    const lista = await json<{ invitaciones: Invitacion[] }>(await api.pedir("/api/admin/invitaciones", { cookie: ana }));
    assert.equal(lista.invitaciones.find((i) => i.id === caducada.invitacion.id)?.estado, "caducada");
    assert.equal(lista.invitaciones.find((i) => i.id === anulada.invitacion.id)?.estado, "revocada");
  });

  it("un alumno recibe 403 solo_admin en todo /api/admin; sin sesión, 401", async () => {
    const bruno = cookieDe(await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: BRUNO }));
    const id = crypto.randomUUID();
    for (const [metodo, ruta, cuerpo] of [
      ["GET", "/api/admin/invitaciones"],
      ["POST", "/api/admin/invitaciones", {}],
      ["DELETE", `/api/admin/invitaciones/${id}`],
      ["GET", "/api/admin/usuarios"],
    ] as const) {
      const r = await api.pedir(ruta, { metodo, cuerpo, cookie: bruno });
      assert.equal(r.status, 403, `${metodo} ${ruta}`);
      assert.equal((await errorDe(r)).codigo, "solo_admin");
      assert.equal((await api.pedir(ruta, { metodo, cuerpo })).status, 401, `${metodo} ${ruta} sin sesión`);
    }
    const { rows } = await pool.query("SELECT 1 FROM invitaciones WHERE creada_por = (SELECT id FROM usuarios WHERE correo = $1)", [BRUNO.correo]);
    assert.equal(rows.length, 0);
  });

  it("la lista de cuentas: alta y último uso, sin nada de su contenido", async () => {
    const { usuarios } = await json<{ usuarios: CuentaAdmin[] }>(await api.pedir("/api/admin/usuarios", { cookie: ana }));
    // Por orden de alta.
    assert.deepEqual(usuarios.map((u) => u.correo).slice(0, 2), [ANA.correo, BRUNO.correo]);
    for (const u of usuarios) {
      assert.deepEqual(Object.keys(u).sort(), ["correo", "creadoEn", "id", "nombre", "rol", "ultimoUso"]);
      assert.ok(u.ultimoUso, "registrarse ya cuenta como uso");
    }
    assert.equal(usuarios.find((u) => u.correo === ANA.correo)?.rol, "admin");
  });

  it("un cambio de rol surte efecto en la siguiente petición", async () => {
    const bruno = cookieDe(await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: BRUNO }));
    await pool.query("UPDATE usuarios SET rol = 'admin' WHERE correo = $1", [BRUNO.correo]);
    assert.equal((await api.pedir("/api/admin/usuarios", { cookie: bruno })).status, 200);
    await pool.query("UPDATE usuarios SET rol = 'alumno' WHERE correo = $1", [BRUNO.correo]);
    assert.equal((await api.pedir("/api/admin/usuarios", { cookie: bruno })).status, 403);
  });

  it("con REGISTRO_ABIERTO=1 no hace falta invitación (y si se trae, se usa)", async () => {
    const abierta = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true });
    try {
      const libre = await json<{ usuario: Usuario }>(await registrar({ correo: "libre@ejemplo.test", nombre: "Libre", contrasena: CONTRASENA }, {}, abierta), 201);
      assert.equal(libre.usuario.rol, "alumno");
      const { invitacion, token } = await invitar();
      await json(await registrar({ correo: "invitada@ejemplo.test", nombre: "Invitada", contrasena: CONTRASENA }, { invitacion: token }, abierta), 201);
      const { rows } = await pool.query("SELECT 1 FROM invitaciones WHERE id = $1 AND usada_en IS NOT NULL", [invitacion.id]);
      assert.equal(rows.length, 1);
    } finally {
      await abierta.cerrar();
    }
  });
});

describe("cuentas: TOKEN_PRIMERA_CUENTA (riesgo B4)", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  const TOKEN = "codigo-de-la-primera-cuenta-1234";

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    api = await levantar({ pool, origenesPermitidos: [ORIGEN], tokenPrimeraCuenta: TOKEN, limitador: limitadorDePrueba(pool) });
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("sin el código (o con uno equivocado) no se crea la primera cuenta; con él, sí", async () => {
    assert.deepEqual(await json(await api.pedir("/api/auth/estado-registro")), { abierto: false, primeraCuenta: true, pideToken: true });
    for (const extra of [{}, { tokenPrimeraCuenta: "otro-codigo-que-no-es-el-bueno" }]) {
      const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...ANA, ...extra } });
      assert.equal(r.status, 403);
      const error = await errorDe(r);
      assert.equal(error.codigo, "token_primera_cuenta");
      assert.ok(error.campos?.tokenPrimeraCuenta);
    }
    const { rows } = await pool.query("SELECT 1 FROM usuarios");
    assert.equal(rows.length, 0);
    const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...ANA, tokenPrimeraCuenta: TOKEN } });
    assert.equal(((await json<{ usuario: Usuario }>(r, 201)).usuario).rol, "admin");
    assert.deepEqual(await json(await api.pedir("/api/auth/estado-registro")), { abierto: false, primeraCuenta: false, pideToken: false });
  });

  it("a los 5 intentos con un código equivocado, 429 desde esa IP", async () => {
    await pool.query("DELETE FROM usuarios");
    const limitado = await levantar({ pool, origenesPermitidos: [ORIGEN], tokenPrimeraCuenta: TOKEN, limitador: limitadorDePrueba(pool) });
    try {
      const intentar = (tokenPrimeraCuenta: string) =>
        limitado.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...ANA, tokenPrimeraCuenta } });
      for (let i = 0; i < 5; i++) assert.equal((await intentar(`malo-malo-malo-malo-malo-${i}`)).status, 403);
      const bloqueado = await intentar(TOKEN);
      assert.equal(bloqueado.status, 429);
      assert.ok(bloqueado.headers.get("retry-after"));
    } finally {
      await limitado.cerrar();
    }
  });

  it("una invitación creada desde la consola también vale para la primera cuenta", async () => {
    await pool.query("DELETE FROM usuarios");
    const { crearInvitacion } = await import("./servicios/invitaciones.js");
    const { token } = await crearInvitacion(pool, { creadaPor: null, correo: null, dias: 1 });
    const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...ANA, invitacion: token } });
    assert.equal(((await json<{ usuario: Usuario }>(r, 201)).usuario).rol, "admin");
  });
});

describe("cuentas: migración 009 (la cuenta que ya había pasa a admin)", { skip: SIN_BD }, () => {
  let pool: Pool;
  before(async () => {
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
  });
  after(() => pool.end());

  it("la cuenta más antigua es admin y el resto alumno; el último uso sale de sus sesiones", async () => {
    const hasta008 = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === "009_varios_usuarios"));
    await migrar(pool, hasta008);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO usuarios (correo, nombre, hash_contrasena, creado_en) VALUES
         ('primera@ejemplo.test', 'Primera', 'x', now() - interval '2 days'),
         ('segunda@ejemplo.test', 'Segunda', 'x', now() - interval '1 day')
       RETURNING id`,
    );
    await pool.query(
      `INSERT INTO sesiones_auth (token_hash, usuario_id, tipo, caduca_en, ultimo_uso)
       VALUES ($1, $2, 'web', now() + interval '1 day', '2026-11-30T10:00:00Z')`,
      [hashToken("a"), rows[0]?.id],
    );
    await migrar(pool);
    const despues = await pool.query<{ correo: string; rol: string; ultimo_uso: Date | null }>("SELECT correo, rol, ultimo_uso FROM usuarios ORDER BY creado_en");
    assert.deepEqual(despues.rows.map((f) => [f.correo, f.rol]), [["primera@ejemplo.test", "admin"], ["segunda@ejemplo.test", "alumno"]]);
    assert.equal(despues.rows[0]?.ultimo_uso?.toISOString(), "2026-11-30T10:00:00.000Z");
    assert.equal(despues.rows[1]?.ultimo_uso, null);
  });
});

describe("cuenta propia: nombre, contraseña, exportar y borrar (ADR 0016)", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let ana = "";
  let bruno = "";
  let limitadorCuenta: LimitadorIntentos;

  /** Entra desde la app: token para `Authorization: Bearer`. */
  const entrarApp = async (cuenta: { correo: string; contrasena: string }) => {
    const r = await fetch(`${api.url}/api/auth/entrar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...cuenta, cliente: "movil" }),
    });
    return (await json<{ token: string }>(r)).token;
  };
  const yoApp = (token: string) => fetch(`${api.url}/api/auth/yo`, { headers: { authorization: `Bearer ${token}` } });
  const entrarWeb = async (cuenta: { correo: string; contrasena: string }) =>
    cookieDe(await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: cuenta }));

  /** Perfil, evaluación y una conversación analizada: deja mensajes, análisis, errores, tarjetas y evaluación. */
  async function conDatos(cookie: string): Promise<{ perfil: Perfil; sesiones: string[] }> {
    const { perfil, sesion } = await json<{ perfil: Perfil; sesion: Sesion }>(
      await api.pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" }, cookie }),
      201,
    );
    const turno = async (id: string, contenido: string) => {
      const r = await api.pedir(`/api/sesiones/${id}/mensajes`, { metodo: "POST", cuerpo: { contenido }, cookie });
      assert.equal(r.status, 200);
      await r.text();
      await json(await api.pedir(`/api/sesiones/${id}/finalizar`, { metodo: "POST", cookie }));
    };
    await turno(sesion.id, "I am living in Dublin since three years.");
    const conversacion = await json<{ sesion: Sesion }>(
      await api.pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "conversacion" }, cookie }),
      201,
    );
    await turno(conversacion.sesion.id, "Yesterday I have went to the cinema with my sister.");
    return { perfil, sesiones: [sesion.id, conversacion.sesion.id] };
  }

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    limitadorCuenta = limitadorDePrueba(pool);
    api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true, limitadorCuenta });
    ana = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: ANA }));
    bruno = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: BRUNO }));
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("cambia el nombre (validado)", async () => {
    const { usuario } = await json<{ usuario: Usuario }>(await api.pedir("/api/cuenta", { metodo: "PATCH", cuerpo: { nombre: "  Bruno G. " }, cookie: bruno }));
    assert.equal(usuario.nombre, "Bruno G.");
    assert.equal((await json<{ usuario: Usuario }>(await api.pedir("/api/auth/yo", { cookie: bruno }))).usuario.nombre, "Bruno G.");
    const vacio = await api.pedir("/api/cuenta", { metodo: "PATCH", cuerpo: { nombre: "   " }, cookie: bruno });
    assert.equal(vacio.status, 400);
    assert.ok((await errorDe(vacio)).campos?.nombre);
    // Sin Origin no se cambia nada (CSRF).
    assert.equal((await api.pedir("/api/cuenta", { metodo: "PATCH", cuerpo: { nombre: "X" }, cookie: bruno, origen: null })).status, 403);
  });

  it("cambiar la contraseña pide la actual, aplica la política y cierra las demás sesiones (web y app)", async () => {
    const otraWeb = await entrarWeb(BRUNO);
    const app = await entrarApp(BRUNO);
    const cambiar = (actual: string, nueva: string, cookie = bruno) =>
      api.pedir("/api/cuenta/contrasena", { metodo: "PUT", cuerpo: { actual, nueva }, cookie });

    const mal = await cambiar("no-es-la-mia-para-nada", "otra-frase-nueva-y-larga");
    assert.equal(mal.status, 403);
    const errorMal = await errorDe(mal);
    assert.equal(errorMal.codigo, "contrasena_incorrecta");
    assert.ok(errorMal.campos?.actual);
    const debil = await cambiar(BRUNO.contrasena, "english12345");
    assert.equal(debil.status, 400);
    assert.ok((await errorDe(debil)).campos?.nueva);
    const igual = await cambiar(BRUNO.contrasena, BRUNO.contrasena);
    assert.equal(igual.status, 400);

    const NUEVA = "faro-nube-trigo-cometa-azul";
    const { sesionesCerradas } = await json<{ sesionesCerradas: number }>(await cambiar(BRUNO.contrasena, NUEVA));
    assert.equal(sesionesCerradas, 2);
    assert.equal((await api.pedir("/api/auth/yo", { cookie: bruno })).status, 200, "la sesión de quien la cambia sigue");
    assert.equal((await api.pedir("/api/auth/yo", { cookie: otraWeb })).status, 401);
    assert.equal((await yoApp(app)).status, 401);
    assert.equal((await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: BRUNO })).status, 401);
    await entrarWeb({ correo: BRUNO.correo, contrasena: NUEVA });
    BRUNO.contrasena = NUEVA;
  });

  it("5 fallos con la contraseña actual bloquean 15 minutos esa cuenta (cambiar y borrar), no las demás", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await api.pedir("/api/cuenta/contrasena", { metodo: "PUT", cuerpo: { actual: `mala-${i}-xxxxxxxx`, nueva: "otra-frase-nueva-y-larga" }, cookie: bruno });
      assert.equal(r.status, 403);
    }
    const bloqueado = await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: BRUNO.contrasena }, cookie: bruno });
    assert.equal(bloqueado.status, 429);
    assert.ok(Number(bloqueado.headers.get("retry-after")) > 0);
    // Otra cuenta no se ve afectada.
    const deAna = await api.pedir("/api/cuenta/contrasena", { metodo: "PUT", cuerpo: { actual: "mala-mala-mala", nueva: "otra-frase-nueva-y-larga" }, cookie: ana });
    assert.equal(deAna.status, 403);
    await adelantarLimites(pool, `${limitadorCuenta.espacio}:`, 15 * 60 * 1000 + 1);
    const r = await api.pedir("/api/cuenta/contrasena", { metodo: "PUT", cuerpo: { actual: "sigue-mal-xxxxxxx", nueva: "otra-frase-nueva-y-larga" }, cookie: bruno });
    assert.equal(r.status, 403, "pasado el bloqueo, vuelve a comprobarse");
  });

  it("exportar: un JSON descargable con todo lo suyo descifrado, nada de otra cuenta y ningún hash", async () => {
    const datosAna = await conDatos(ana);
    const datosBruno = await conDatos(bruno);
    const r = await api.pedir("/api/cuenta/exportacion", { cookie: bruno });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition") ?? "", /^attachment; filename="ltech-mis-datos-\d{4}-\d{2}-\d{2}\.json"$/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const texto = await r.text();
    const exportado = JSON.parse(texto) as {
      formato: string;
      cuenta: { correo: string; rol: string };
      sesionesAbiertas: unknown[];
      usoIA: { llamadas: number }[];
      perfiles: {
        id: string;
        evaluaciones: { justificacion: string }[];
        errores: { dicho: string; apariciones: { dicho: string }[] }[];
        tarjetas: { ejemplo: string; repasos: unknown[] }[];
        sesiones: { id: string; mensajes: { rol: string; contenido: string }[]; analisis: unknown; resumen: string | null }[];
      }[];
    };
    assert.equal(exportado.formato, "ltech-exportacion/1");
    assert.equal(exportado.cuenta.correo, BRUNO.correo);
    assert.ok(exportado.sesionesAbiertas.length >= 1);
    assert.ok(exportado.usoIA.length === 1 && (exportado.usoIA[0]?.llamadas ?? 0) > 0);
    const [perfil] = exportado.perfiles;
    assert.equal(exportado.perfiles.length, 1);
    assert.equal(perfil?.id, datosBruno.perfil.id);
    assert.deepEqual(perfil?.sesiones.map((s) => s.id), datosBruno.sesiones);
    const mensajes = perfil?.sesiones.flatMap((s) => s.mensajes) ?? [];
    assert.ok(mensajes.some((m) => m.rol === "usuario" && m.contenido === "Yesterday I have went to the cinema with my sister."));
    assert.ok(perfil?.sesiones.some((s) => s.analisis !== null && s.resumen));
    assert.ok((perfil?.evaluaciones.length ?? 0) >= 1 && perfil?.evaluaciones.every((e) => !e.justificacion.startsWith("v2:")));
    assert.ok((perfil?.errores.length ?? 0) > 0 && perfil?.errores.every((e) => !e.dicho.startsWith("v2:") && e.apariciones.length > 0));
    assert.ok((perfil?.tarjetas.length ?? 0) > 0 && perfil?.tarjetas.every((t) => !t.ejemplo.startsWith("v2:")));
    // Nada cifrado, ni de Ana, ni hashes de contraseña o de tokens.
    assert.doesNotMatch(texto, /"v[12]:[A-Za-z0-9+/=]+:/);
    for (const ajeno of [ANA.correo, datosAna.perfil.id, ...datosAna.sesiones, "scrypt$", "token_hash", "hash_contrasena"]) {
      assert.ok(!texto.includes(ajeno), ajeno);
    }
    // Sin sesión, nada.
    assert.equal((await api.pedir("/api/cuenta/exportacion")).status, 401);
  });

  it("borrar la cuenta pide la contraseña y se lleva todo; sus sesiones web y de la app dejan de valer al instante", async () => {
    const carla = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: CARLA }));
    const { perfil } = await conDatos(carla);
    const app = await entrarApp(CARLA);
    const otraWeb = await entrarWeb(CARLA);
    const { rows: [fila] } = await pool.query<{ id: string }>("SELECT id FROM usuarios WHERE correo = $1", [CARLA.correo]);
    const id = fila?.id ?? "";
    const contar = async () => {
      const { rows } = await pool.query<Record<string, number>>(
        `SELECT
           (SELECT count(*)::int FROM perfiles_idioma WHERE usuario_id = $1) AS perfiles,
           (SELECT count(*)::int FROM sesiones WHERE perfil_id = $2) AS sesiones,
           (SELECT count(*)::int FROM mensajes_sesion m JOIN sesiones s ON s.id = m.sesion_id WHERE s.perfil_id = $2) AS mensajes,
           (SELECT count(*)::int FROM errores WHERE perfil_id = $2) AS errores,
           (SELECT count(*)::int FROM tarjetas_vocabulario WHERE perfil_id = $2) AS tarjetas,
           (SELECT count(*)::int FROM evaluaciones WHERE perfil_id = $2) AS evaluaciones,
           (SELECT count(*)::int FROM sesiones_auth WHERE usuario_id = $1) AS accesos,
           (SELECT count(*)::int FROM uso_ia WHERE usuario_id = $1) AS uso_ia,
           (SELECT count(*)::int FROM usuarios WHERE id = $1) AS cuenta`,
        [id, perfil.id],
      );
      return rows[0] ?? {};
    };
    const antes = await contar();
    for (const [clave, n] of Object.entries(antes)) assert.ok(n > 0, `${clave} antes de borrar`);

    const mal = await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: "no-es-la-suya-xx" }, cookie: carla });
    assert.equal(mal.status, 403);
    assert.ok((await errorDe(mal)).campos?.contrasena);
    const sinContrasena = await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: {}, cookie: carla });
    assert.equal(sinContrasena.status, 400);

    const r = await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: CARLA.contrasena }, cookie: carla });
    assert.equal(r.status, 204);
    assert.match(r.headers.getSetCookie().join(";"), /ltech_sesion=;/);
    for (const [clave, n] of Object.entries(await contar())) assert.equal(n, 0, `${clave} después de borrar`);
    for (const respuesta of [await api.pedir("/api/auth/yo", { cookie: carla }), await api.pedir("/api/auth/yo", { cookie: otraWeb }), await yoApp(app)]) {
      assert.equal(respuesta.status, 401);
      assert.equal((await errorDe(respuesta)).codigo, "caducada");
    }
    assert.equal((await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: CARLA })).status, 401);
    // Ana y Bruno siguen como estaban.
    assert.equal((await api.pedir("/api/auth/yo", { cookie: ana })).status, 200);
  });

  it("la única admin no puede borrarse mientras haya otras cuentas; si queda sola, sí (y vuelve la «primera cuenta»)", async () => {
    const noPuede = await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: ANA.contrasena }, cookie: ana });
    assert.equal(noPuede.status, 409);
    assert.equal((await errorDe(noPuede)).codigo, "ultimo_admin");
    assert.equal((await api.pedir("/api/auth/yo", { cookie: ana })).status, 200);

    // Con otra admin, sí puede.
    await pool.query("UPDATE usuarios SET rol = 'admin' WHERE correo = $1", [BRUNO.correo]);
    assert.equal((await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: ANA.contrasena }, cookie: ana })).status, 204);
    // Bruno, ya solo y admin, puede borrarse: la base de datos queda sin cuentas.
    assert.equal((await api.pedir("/api/cuenta", { metodo: "DELETE", cuerpo: { contrasena: BRUNO.contrasena }, cookie: bruno })).status, 204);
    const quedan = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM usuarios");
    assert.equal(quedan.rows[0]?.n, 0);
    const estado = await json<{ primeraCuenta: boolean }>(await api.pedir("/api/auth/estado-registro"));
    assert.equal(estado.primeraCuenta, true);
  });
});
