/**
 * Pruebas con PostgreSQL real. Solo corren si TEST_DATABASE_URL está definida (en la CI y con
 * `node scripts/ci.mjs --api-db`); si no, se saltan.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { hashToken, LIMITES_INTENTOS, type LimitadorIntentos } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { type Migracion, migrar, MIGRATIONS, type Pool } from "./db.js";
import { adelantarLimites, cookieDe, levantar, limitadorDePrueba, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas, leerSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

const ORIGENES = ["http://localhost:3000"];
const CUENTA = { correo: "Lucia.Martin@Ejemplo.test ", nombre: "Lucía", contrasena: "caballo-correcto-pila-grapa" };

type CuerpoError = { error: { codigo: string; mensaje: string; campos?: Record<string, string> } };
const leerError = async (r: Response) => ((await r.json()) as CuerpoError).error;

describe("base de datos: migraciones y semillas", { skip: SIN_BD }, () => {
  let pool: Pool;
  before(async () => {
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
  });
  after(() => pool.end());

  it("aplica las migraciones una sola vez, también si arrancan dos copias a la vez", async () => {
    const [a, b] = await Promise.all([migrar(pool), migrar(pool)]);
    assert.deepEqual([...(a ?? []), ...(b ?? [])], MIGRATIONS.map((m) => m.id));
    assert.deepEqual(await migrar(pool), []);
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM migraciones ORDER BY id");
    assert.deepEqual(rows.map((r) => r.id), MIGRATIONS.map((m) => m.id));
  });

  it("crea todas las tablas del modelo", async () => {
    const { rows } = await pool.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    const tablas = new Set(rows.map((r) => r.tablename));
    for (const tabla of [
      "usuarios", "sesiones_auth", "idiomas", "categorias_error", "perfiles_idioma", "evaluaciones", "sesiones",
      "mensajes_sesion", "analisis_sesion", "errores", "apariciones_error", "tarjetas_vocabulario", "repasos_tarjeta",
      "unidades_curriculo", "progreso_curriculo",
    ]) {
      assert.ok(tablas.has(tabla), `falta la tabla ${tabla}`);
    }
  });

  it("una migración que falla no deja nada a medias", async () => {
    const rotas: Migracion[] = [
      ...MIGRATIONS,
      { id: "998_buena", sql: "CREATE TABLE prueba_buena (id int)" },
      { id: "999_rota", sql: "CREATE TABLE prueba_rota (id int); SELECT * FROM no_existe" },
    ];
    await assert.rejects(migrar(pool, rotas), /no_existe/);
    const { rows } = await pool.query("SELECT 1 FROM pg_tables WHERE tablename IN ('prueba_buena', 'prueba_rota')");
    assert.equal(rows.length, 0);
    assert.equal((await pool.query("SELECT 1 FROM migraciones WHERE id LIKE '99%'")).rowCount, 0);
  });

  it("las restricciones del esquema rechazan datos imposibles", async () => {
    await assert.rejects(
      pool.query("INSERT INTO usuarios (correo, nombre, hash_contrasena) VALUES ('Mayus@x.test', 'x', 'h')"),
      /check constraint/,
    );
    await assert.rejects(
      pool.query("INSERT INTO categorias_error (idioma_codigo, clave, nombre, descripcion) VALUES (NULL, 'x', 'x', 'x'), (NULL, 'x', 'y', 'y')"),
      /duplicate key/,
    );
  });

  it("carga las semillas de forma idempotente", async () => {
    const semillas = leerSemillas();
    await cargarSemillas(pool, semillas);
    const contar = async () => (await pool.query<{ i: number; c: number; u: number }>(
      `SELECT (SELECT count(*)::int FROM idiomas) AS i, (SELECT count(*)::int FROM categorias_error) AS c,
              (SELECT count(*)::int FROM unidades_curriculo) AS u`,
    )).rows[0];
    const primera = await contar();
    const { rows: [antes] } = await pool.query<{ actualizado_en: Date }>("SELECT actualizado_en FROM idiomas WHERE codigo = 'en'");
    await cargarSemillas(pool, semillas);
    assert.deepEqual(await contar(), primera);
    const { rows: [despues] } = await pool.query<{ actualizado_en: Date }>("SELECT actualizado_en FROM idiomas WHERE codigo = 'en'");
    assert.equal(despues?.actualizado_en.getTime(), antes?.actualizado_en.getTime(), "sin cambios no se toca actualizado_en");

    const totalCategorias = semillas.categoriasGenerales.length + semillas.idiomas.reduce((n, i) => n + i.categoriasError.length, 0);
    assert.equal(primera?.i, semillas.idiomas.length);
    assert.equal(primera?.c, totalCategorias);
    assert.equal(primera?.u, semillas.idiomas.reduce((n, i) => n + i.unidades.length, 0));

    // Un cambio en el JSON se refleja al volver a cargar.
    const en = semillas.idiomas.find((i) => i.codigo === "en");
    assert.ok(en);
    await cargarSemillas(pool, { ...semillas, idiomas: [{ ...en, activo: false }] });
    const { rows } = await pool.query<{ activo: boolean }>("SELECT activo FROM idiomas WHERE codigo = 'en'");
    assert.equal(rows[0]?.activo, false);
    await cargarSemillas(pool, semillas);
  });

  it("al añadir niveles al currículo, las unidades A1 y el progreso de un perfil no cambian", async () => {
    // Un stack que solo tenía las A1 (como antes de añadir A2 y B1), con un perfil que ya había avanzado.
    const semillas = leerSemillas();
    const soloA1 = { ...semillas, idiomas: semillas.idiomas.map((i) => ({ ...i, unidades: i.unidades.filter((u) => u.nivel === "A1") })) };
    await pool.query("DELETE FROM unidades_curriculo WHERE nivel <> 'A1'");
    await cargarSemillas(pool, soloA1);
    const unidadesA1 = async () => (await pool.query<{ id: string; clave: string; orden: number }>(
      "SELECT id, clave, orden FROM unidades_curriculo WHERE idioma_codigo = 'it' ORDER BY orden",
    )).rows;
    const antes = await unidadesA1();
    assert.equal(antes.length, soloA1.idiomas.find((i) => i.codigo === "it")?.unidades.length);
    const { rows: [usuario] } = await pool.query<{ id: string }>(
      "INSERT INTO usuarios (correo, nombre, hash_contrasena) VALUES ('curriculo@ejemplo.test', 'C', 'h') RETURNING id",
    );
    const { rows: [perfil] } = await pool.query<{ id: string }>(
      "INSERT INTO perfiles_idioma (usuario_id, idioma_codigo, modo, unidad_actual_id) VALUES ($1, 'it', 'desde_cero', $2) RETURNING id",
      [usuario?.id, antes[2]?.id],
    );
    await pool.query(
      `INSERT INTO progreso_curriculo (perfil_id, unidad_id, estado) VALUES ($1, $2, 'completada'), ($1, $3, 'completada'), ($1, $4, 'en_curso')`,
      [perfil?.id, antes[0]?.id, antes[1]?.id, antes[2]?.id],
    );
    const progreso = async () => (await pool.query<{ unidad_id: string; estado: string }>(
      "SELECT unidad_id, estado FROM progreso_curriculo WHERE perfil_id = $1 ORDER BY unidad_id", [perfil?.id],
    )).rows;
    const progresoAntes = await progreso();

    await cargarSemillas(pool, semillas);
    await cargarSemillas(pool, semillas);
    const despues = await unidadesA1();
    assert.equal(despues.length, semillas.idiomas.find((i) => i.codigo === "it")?.unidades.length);
    assert.deepEqual(despues.slice(0, antes.length), antes, "mismos ids, claves y orden para las A1");
    assert.ok(despues.slice(antes.length).every((u, i) => u.orden === antes.length + i + 1), "las nuevas van detrás");
    assert.deepEqual(await progreso(), progresoAntes);
    const { rows: [actual] } = await pool.query<{ unidad_actual_id: string }>("SELECT unidad_actual_id FROM perfiles_idioma WHERE id = $1", [perfil?.id]);
    assert.equal(actual?.unidad_actual_id, antes[2]?.id);
    await pool.query("DELETE FROM usuarios WHERE id = $1", [usuario?.id]);
  });
});

describe("API: autenticación, idiomas y errores", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let abierta: Servidor;
  let limitador: LimitadorIntentos;

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    limitador = limitadorDePrueba(pool);
    api = await levantar({ pool, origenesPermitidos: ORIGENES, registroAbierto: false, limitador });
    abierta = await levantar({ pool, origenesPermitidos: ORIGENES, registroAbierto: true });
  });
  after(async () => {
    await api.cerrar();
    await abierta.cerrar();
    await pool.end();
  });

  const entrar = (correo: string, contrasena: string) =>
    api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo, contrasena } });

  it("GET /api/salud comprueba la base de datos y lleva las cabeceras de seguridad", async () => {
    const r = await api.pedir("/api/salud");
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { estado: "ok" });
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    assert.equal(r.headers.get("x-powered-by"), null);
  });

  it("rechaza una contraseña débil con datos_invalidos en el campo", async () => {
    for (const contrasena of ["corta", "english12345", "lucia-y-sus-cosas"]) {
      const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...CUENTA, contrasena } });
      assert.equal(r.status, 400, contrasena);
      const error = await leerError(r);
      assert.equal(error.codigo, "datos_invalidos");
      assert.ok(error.campos?.contrasena, contrasena);
    }
    const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo: "no-es-correo", nombre: "" } });
    const error = await leerError(r);
    assert.deepEqual(Object.keys(error.campos ?? {}).sort(), ["contrasena", "correo", "nombre"]);
  });

  it("registra la primera cuenta (admin) aunque el registro esté cerrado, y ninguna más sin invitación", async () => {
    assert.deepEqual(await (await api.pedir("/api/auth/estado-registro")).json(), { abierto: true, primeraCuenta: true, pideToken: false });
    const r = await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: CUENTA });
    assert.equal(r.status, 201);
    const { usuario } = (await r.json()) as { usuario: { id: string; correo: string; nombre: string; rol: string; creadoEn: string } };
    assert.equal(usuario.correo, "lucia.martin@ejemplo.test");
    assert.equal(usuario.rol, "admin");
    assert.equal(usuario.nombre, "Lucía");
    assert.match(usuario.creadoEn, /^\d{4}-\d{2}-\d{2}T/);
    const cookie = r.headers.getSetCookie()[0] ?? "";
    assert.match(cookie, /^ltech_sesion=[A-Za-z0-9_-]{43};/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.doesNotMatch(cookie, /Secure/);

    // En la base de datos, solo el hash del token y de la contraseña.
    const token = cookieDe(r).split("=")[1] ?? "";
    const { rows } = await pool.query<{ token_hash: string }>("SELECT token_hash FROM sesiones_auth");
    assert.deepEqual(rows.map((f) => f.token_hash), [hashToken(token)]);
    const { rows: [u] } = await pool.query<{ hash_contrasena: string }>("SELECT hash_contrasena FROM usuarios");
    assert.match(u?.hash_contrasena ?? "", /^scrypt\$32768\$8\$3\$/);

    assert.deepEqual(await (await api.pedir("/api/auth/estado-registro")).json(), { abierto: false, primeraCuenta: false, pideToken: false });
    const segunda = await api.pedir("/api/auth/registro", {
      metodo: "POST",
      cuerpo: { correo: "otra@ejemplo.test", nombre: "Otra", contrasena: "verde-tren-lluvia-sol" },
    });
    assert.equal(segunda.status, 403);
    assert.equal((await leerError(segunda)).codigo, "registro_cerrado");
  });

  it("con REGISTRO_ABIERTO=1 se pueden crear más cuentas, pero no con un correo usado", async () => {
    assert.deepEqual(await (await abierta.pedir("/api/auth/estado-registro")).json(), { abierto: true, primeraCuenta: false, pideToken: false });
    const nueva = await abierta.pedir("/api/auth/registro", {
      metodo: "POST",
      cuerpo: { correo: "otra@ejemplo.test", nombre: "Otra", contrasena: "verde-tren-lluvia-sol" },
    });
    assert.equal(nueva.status, 201);
    assert.equal(((await nueva.json()) as { usuario: { rol: string } }).usuario.rol, "alumno");
    const repetida = await abierta.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { ...CUENTA, correo: "LUCIA.martin@ejemplo.test" } });
    assert.equal(repetida.status, 409);
    assert.equal((await leerError(repetida)).codigo, "correo_en_uso");
  });

  it("entra, dice quién soy y sale", async () => {
    const r = await entrar("  LUCIA.MARTIN@ejemplo.test", CUENTA.contrasena);
    assert.equal(r.status, 200);
    const cookie = cookieDe(r);
    assert.equal(((await r.json()) as { usuario: { correo: string } }).usuario.correo, "lucia.martin@ejemplo.test");

    const yo = await api.pedir("/api/auth/yo", { cookie });
    assert.equal(yo.status, 200);
    assert.equal(((await yo.json()) as { usuario: { nombre: string } }).usuario.nombre, "Lucía");

    const salir = await api.pedir("/api/auth/salir", { metodo: "POST", cookie });
    assert.equal(salir.status, 204);
    assert.match(salir.headers.getSetCookie()[0] ?? "", /^ltech_sesion=;.*Expires=Thu, 01 Jan 1970/);
    const despues = await api.pedir("/api/auth/yo", { cookie });
    assert.equal(despues.status, 401);
    assert.equal((await leerError(despues)).codigo, "caducada");
  });

  it("sin cookie, 401 sin_sesion; con una cookie inventada, 401 caducada", async () => {
    const sin = await api.pedir("/api/auth/yo");
    assert.equal(sin.status, 401);
    assert.equal((await leerError(sin)).codigo, "sin_sesion");
    const inventada = await api.pedir("/api/auth/yo", { cookie: `ltech_sesion=${"a".repeat(43)}` });
    assert.equal((await leerError(inventada)).codigo, "caducada");
    const idiomas = await api.pedir("/api/idiomas");
    assert.equal(idiomas.status, 401);
  });

  it("mismo error para un correo que no existe y para una contraseña equivocada", async () => {
    const malCorreo = await entrar("nadie@ejemplo.test", CUENTA.contrasena);
    const malaContrasena = await entrar(CUENTA.correo, "no-es-la-contrasena");
    assert.equal(malCorreo.status, 401);
    assert.equal(malaContrasena.status, 401);
    assert.deepEqual(await malCorreo.json(), await malaContrasena.json());
  });

  it("bloquea tras demasiados intentos con 429 y Retry-After, y se desbloquea a los 15 minutos", async () => {
    const correo = "otra@ejemplo.test";
    for (let i = 0; i < LIMITES_INTENTOS.par; i++) {
      assert.equal((await entrar(correo, `mala-${i}-contrasena`)).status, 401);
    }
    const bloqueada = await entrar(correo, "verde-tren-lluvia-sol");
    assert.equal(bloqueada.status, 429);
    assert.equal((await leerError(bloqueada)).codigo, "demasiados_intentos");
    assert.equal(bloqueada.headers.get("retry-after"), "900");
    // Otra cuenta desde la misma IP sigue pudiendo entrar.
    assert.equal((await entrar(CUENTA.correo, CUENTA.contrasena)).status, 200);

    await adelantarLimites(pool, `${limitador.espacio}:`, 15 * 60 * 1000 + 1);
    assert.equal((await entrar(correo, "verde-tren-lluvia-sol")).status, 200);
  });

  it("con la web como proxy de confianza, el límite va por la IP real: correos inventados no bloquean al dueño", async () => {
    const conProxy = await levantar({ pool, origenesPermitidos: ORIGENES, proxiesDeConfianza: ["loopback"], limitador: limitadorDePrueba(pool) });
    const sinProxy = await levantar({ pool, origenesPermitidos: ORIGENES, proxiesDeConfianza: [], limitador: limitadorDePrueba(pool) });
    const entrarDesde = (servidor: Servidor, ip: string, correo: string, contrasena: string) =>
      fetch(`${servidor.url}/api/auth/entrar`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGENES[0] ?? "", "x-forwarded-for": ip },
        body: JSON.stringify({ correo, contrasena }),
      });
    try {
      for (const servidor of [conProxy, sinProxy]) {
        for (let i = 0; i < LIMITES_INTENTOS.ip; i++) {
          assert.equal((await entrarDesde(servidor, "198.51.100.66", `inventado${i}@ejemplo.test`, "mala-contrasena-1")).status, 401);
        }
        assert.equal((await entrarDesde(servidor, "198.51.100.66", "otro@ejemplo.test", "mala-contrasena-1")).status, 429);
      }
      // La API cree la IP que pone la web: el atacante solo se ha bloqueado a sí mismo.
      assert.equal((await entrarDesde(conProxy, "203.0.113.7", CUENTA.correo, CUENTA.contrasena)).status, 200);
      // Sin proxies de confianza, la cabecera no cuenta: todas las peticiones son de la misma IP (la conexión).
      assert.equal((await entrarDesde(sinProxy, "203.0.113.7", CUENTA.correo, CUENTA.contrasena)).status, 429);
    } finally {
      await conProxy.cerrar();
      await sinProxy.cerrar();
    }
  });

  it("caduca por inactividad a los 30 días y siempre a los 90; apunta el uso como mucho cada minuto", async () => {
    const cookie = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const token = cookie.split("=")[1] ?? "";
    const actualizar = (sql: string) => pool.query(`UPDATE sesiones_auth SET ${sql} WHERE token_hash = $1`, [hashToken(token)]);
    const ultimoUso = async () =>
      (await pool.query<{ u: Date }>("SELECT ultimo_uso AS u FROM sesiones_auth WHERE token_hash = $1", [hashToken(token)])).rows[0]?.u;

    // Uso reciente: no se vuelve a escribir.
    await actualizar("ultimo_uso = now() - interval '30 seconds'");
    const antes = await ultimoUso();
    assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 200);
    assert.equal((await ultimoUso())?.getTime(), antes?.getTime());

    // Hace más de un minuto: se apunta.
    await actualizar("ultimo_uso = now() - interval '10 minutes'");
    assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 200);
    assert.ok(Date.now() - ((await ultimoUso())?.getTime() ?? 0) < 60_000);

    await actualizar("ultimo_uso = now() - interval '31 days'");
    const inactiva = await api.pedir("/api/auth/yo", { cookie });
    assert.equal(inactiva.status, 401);
    assert.equal((await leerError(inactiva)).codigo, "inactividad");

    await actualizar("ultimo_uso = now(), caduca_en = now() - interval '1 second'");
    const caducada = await api.pedir("/api/auth/yo", { cookie });
    assert.equal(caducada.status, 401);
    assert.equal((await leerError(caducada)).codigo, "caducada");
  });

  it("al entrar con una cookie anterior, esa sesión se cierra", async () => {
    const anterior = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const r = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: CUENTA.correo, contrasena: CUENTA.contrasena }, cookie: anterior });
    assert.equal(r.status, 200);
    assert.equal((await api.pedir("/api/auth/yo", { cookie: anterior })).status, 401);
    assert.equal((await api.pedir("/api/auth/yo", { cookie: cookieDe(r) })).status, 200);
  });

  it("POST /api/auth/salir-de-todo cierra todas las sesiones del usuario, y solo las suyas", async () => {
    const usuarioId = async (cookie: string) => ((await (await api.pedir("/api/auth/yo", { cookie })).json()) as { usuario: { id: string } }).usuario.id;
    const a = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const b = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const otra = cookieDe(await entrar("otra@ejemplo.test", "verde-tren-lluvia-sol"));
    const id = await usuarioId(a);
    assert.equal((await api.pedir("/api/auth/salir-de-todo", { metodo: "POST" })).status, 401);
    const r = await api.pedir("/api/auth/salir-de-todo", { metodo: "POST", cookie: a });
    assert.equal(r.status, 204);
    assert.match(r.headers.getSetCookie()[0] ?? "", /^ltech_sesion=;/);
    for (const cookie of [a, b]) assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 401);
    assert.equal((await pool.query("SELECT 1 FROM sesiones_auth WHERE usuario_id = $1", [id])).rowCount, 0);
    assert.equal((await api.pedir("/api/auth/yo", { cookie: otra })).status, 200, "las de otra cuenta siguen");
    // Exige Origin, como todo lo que cambia datos.
    assert.equal((await api.pedir("/api/auth/salir-de-todo", { metodo: "POST", cookie: otra, origen: null })).status, 403);
  });

  it("con COOKIE_SEGURA=1: cookie __Host- con Secure, HSTS, y la cookie sin prefijo no vale", async () => {
    const segura = await levantar({ pool, origenesPermitidos: ORIGENES, cookieSegura: true, limitador: limitadorDePrueba(pool) });
    try {
      const r = await segura.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: CUENTA.correo, contrasena: CUENTA.contrasena } });
      assert.equal(r.status, 200);
      const cabecera = r.headers.getSetCookie()[0] ?? "";
      assert.match(cabecera, /^__Host-ltech_sesion=[A-Za-z0-9_-]{43};/);
      assert.match(cabecera, /; Secure/);
      assert.match(cabecera, /Path=\//);
      assert.doesNotMatch(cabecera, /Domain=/i);
      assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000");
      const cookie = cookieDe(r);
      assert.equal((await segura.pedir("/api/auth/yo", { cookie })).status, 200);
      // El mismo token con el nombre sin prefijo (el que podría fijar otro subdominio) no cuenta.
      assert.equal((await segura.pedir("/api/auth/yo", { cookie: cookie.replace("__Host-", "") })).status, 401);
    } finally {
      await segura.cerrar();
    }
    // Sin HTTPS, ni prefijo ni HSTS (el navegador rechazaría una cookie __Host- sin Secure).
    const r = await entrar(CUENTA.correo, CUENTA.contrasena);
    assert.match(r.headers.getSetCookie()[0] ?? "", /^ltech_sesion=/);
    assert.equal(r.headers.get("strict-transport-security"), null);
  });

  it("la sesión nueva caduca a los 90 días como máximo", async () => {
    const cookie = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const { rows } = await pool.query<{ dias: number }>(
      "SELECT extract(epoch FROM caduca_en - creada_en) / 86400 AS dias FROM sesiones_auth WHERE token_hash = $1",
      [hashToken(cookie.split("=")[1] ?? "")],
    );
    assert.equal(Math.round(Number(rows[0]?.dias)), 90);
  });

  it("rechaza las peticiones que cambian datos sin un Origin permitido", async () => {
    for (const origen of [null, "https://malo.example", "http://localhost:3000.malo.example"]) {
      const r = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: CUENTA.correo, contrasena: CUENTA.contrasena }, origen });
      assert.equal(r.status, 403, String(origen));
      assert.equal((await leerError(r)).codigo, "origen_no_permitido");
    }
    // Las de lectura no lo necesitan.
    assert.equal((await api.pedir("/api/auth/estado-registro", { origen: null })).status, 200);
  });

  it("GET /api/idiomas devuelve los activos con sus categorías de error", async () => {
    const cookie = cookieDe(await entrar(CUENTA.correo, CUENTA.contrasena));
    const r = await api.pedir("/api/idiomas", { cookie });
    assert.equal(r.status, 200);
    const { idiomas } = (await r.json()) as {
      idiomas: { codigo: string; nombre: string; nombreNativo: string; modoPorDefecto: string; categoriasError: { clave: string }[] }[];
    };
    assert.deepEqual(idiomas.map((i) => i.codigo).sort(), ["de", "en", "fr", "it"]);
    const en = idiomas.find((i) => i.codigo === "en");
    assert.equal(en?.modoPorDefecto, "perfeccionamiento");
    assert.equal(en?.nombreNativo, "English");
    const claves = en?.categoriasError.map((c) => c.clave) ?? [];
    assert.equal(claves[0], "gramatica", "las generales van primero");
    assert.ok(claves.includes("phrasal-verbs"));
    assert.deepEqual(Object.keys(en?.categoriasError[0] ?? {}).sort(), ["clave", "descripcion", "nombre"]);

    await pool.query("UPDATE idiomas SET activo = false WHERE codigo = 'de'");
    const sinAleman = (await (await api.pedir("/api/idiomas", { cookie })).json()) as { idiomas: { codigo: string }[] };
    assert.ok(!sinAleman.idiomas.some((i) => i.codigo === "de"));
    await pool.query("UPDATE idiomas SET activo = true WHERE codigo = 'de'");
  });

  it("los errores siempre tienen la forma { error: { codigo, mensaje } }", async () => {
    const noExiste = await api.pedir("/api/no-existe");
    assert.equal(noExiste.status, 404);
    assert.equal((await leerError(noExiste)).codigo, "no_encontrado");

    const jsonRoto = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: "{ roto" });
    assert.equal(jsonRoto.status, 400);
    assert.equal((await leerError(jsonRoto)).codigo, "datos_invalidos");

    const enorme = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: "x".repeat(20_000), contrasena: "y" } });
    assert.equal(enorme.status, 413);
    assert.equal((await leerError(enorme)).codigo, "datos_invalidos");
  });
});
