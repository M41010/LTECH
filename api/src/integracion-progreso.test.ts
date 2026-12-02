/**
 * Pruebas de integración del panel de progreso y de la racha, con PostgreSQL real y datos sembrados directamente
 * en la base (sesiones, evaluaciones, errores, apariciones, tarjetas y repasos a días concretos): un perfil sin
 * datos, la racha en otra zona horaria (dos sesiones a ambos lados de la medianoche local que en UTC caen el mismo
 * día), el periodo `desde`, la validación de `zona` y `desde`, y el aislamiento entre usuarios. Solo corren si
 * TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { PerfilConRacha, Progreso, Racha } from "@nucleo/progreso";
import type { Perfil } from "@nucleo/tipos";
import { CIFRADAS, iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

const NUEVA_YORK = "America/New_York";
const DUBLIN = "Europe/Dublin";
const DIA_MS = 86_400_000;

describe("API del progreso: racha, actividad, niveles, errores y vocabulario", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let lucia = "";
  let otra = "";
  let perfil: Perfil;
  let perfilOtra: Perfil;

  const json = async <T>(r: Response, estado = 200): Promise<T> => {
    const cuerpo = (await r.json()) as T;
    assert.equal(r.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };
  const progreso = async (perfilId: string, query = "", cookie = lucia) =>
    json<Progreso>(await api.pedir(`/api/perfiles/${perfilId}/progreso${query}`, { cookie }));

  /** Instante de `hora` (local) del día `hoy − diasAtras` en `zona`, según el reloj de la base de datos. */
  const instante = async (zona: string, diasAtras: number, hora: string): Promise<Date> => {
    const { rows } = await pool.query<{ t: Date }>(
      "SELECT ((((now() AT TIME ZONE $1)::date - $2::int) + $3::time) AT TIME ZONE $1) AS t",
      [zona, diasAtras, hora],
    );
    return rows[0]!.t;
  };

  async function sesion(perfilId: string, inicio: Date, minutos: number, estado = "analizada"): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO sesiones (perfil_id, tipo, estado, iniciada_en, finalizada_en, duracion_segundos)
       VALUES ($1, 'conversacion', $2, $3, $3::timestamptz + make_interval(mins => $4), $4 * 60) RETURNING id`,
      [perfilId, estado, inicio, minutos],
    );
    return rows[0]!.id;
  }

  async function evaluacion(perfilId: string, creada: Date, nivel: string): Promise<void> {
    const id = randomUUID();
    const niveles = { comprension_oral: null, expresion_oral: null, lectura: nivel, escritura: nivel, gramatica: nivel, vocabulario: nivel };
    await pool.query(
      `INSERT INTO evaluaciones (id, perfil_id, tipo, niveles, justificacion, modelo, version_prompt, creada_en)
       VALUES ($1, $2, 'reevaluacion', $3, $4, 'falso', 'v1', $5)`,
      [id, perfilId, JSON.stringify(niveles), CIFRADAS.justificacion.cifrar(id, "Justificación de prueba."), creada],
    );
  }

  async function error(
    perfilId: string,
    categoria: string,
    clave: string,
    primeraVez: Date,
    superadoEn: Date | null,
    apariciones: { sesionId: string; cuando: Date }[],
  ): Promise<void> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO errores (id, perfil_id, categoria_id, clave_patron, dicho, correccion, explicacion, veces_visto, primera_vez,
         ultima_vez, estado, superado_en)
       VALUES ($1, $2, (SELECT id FROM categorias_error WHERE clave = $3 ORDER BY idioma_codigo NULLS LAST LIMIT 1), $4, $5, $6, $7,
         $8, $9, $9, $10, $11)`,
      [
        id,
        perfilId,
        categoria,
        clave,
        CIFRADAS.errorDicho.cifrar(id, "dicho"),
        CIFRADAS.errorCorreccion.cifrar(id, "corrección"),
        CIFRADAS.errorExplicacion.cifrar(id, "explicación"),
        apariciones.length,
        primeraVez,
        superadoEn ? "superado" : "activo",
        superadoEn,
      ],
    );
    for (const a of apariciones) {
      const aid = randomUUID();
      await pool.query(
        `INSERT INTO apariciones_error (id, error_id, sesion_id, dicho, correccion, gravedad, creada_en)
         VALUES ($1, $2, $3, $4, $5, 'menor', $6)`,
        [aid, id, a.sesionId, CIFRADAS.aparicionDicho.cifrar(aid, "dicho"), CIFRADAS.aparicionCorreccion.cifrar(aid, "corrección"), a.cuando],
      );
    }
  }

  async function tarjeta(perfilId: string, expresion: string, estado: string, repasos: { nota: number; cuando: Date }[]): Promise<void> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO tarjetas_vocabulario (id, perfil_id, expresion, traduccion, ejemplo, estado) VALUES ($1, $2, $3, 'traducción', $4, $5)`,
      [id, perfilId, expresion, CIFRADAS.tarjetaEjemplo.cifrar(id, "Ejemplo."), estado],
    );
    for (const r of repasos) {
      await pool.query(
        `INSERT INTO repasos_tarjeta (tarjeta_id, nota, repasada_en, estabilidad_antes, dificultad_antes, dias_transcurridos)
         VALUES ($1, $2, $3, 0, 0, 0)`,
        [id, r.nota, r.cuando],
      );
    }
  }

  /** La fecha (`AAAA-MM-DD`) de hace `n` días contando desde `hoy`. */
  const diaAntes = (hoy: string, n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) - n * DIA_MS).toISOString().slice(0, 10);

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 7));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], registroAbierto: true });
    const registrar = async (correo: string, nombre: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre, contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test", "Lucía");
    otra = await registrar("otra@ejemplo.test", "Otra");
    const crear = async (cookie: string) =>
      (await json<{ perfil: Perfil }>(await api.pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" }, cookie }), 201)).perfil;
    perfil = await crear(lucia);
    perfilOtra = await crear(otra);
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("sin datos: racha a cero, 90 días vacíos, sin niveles, errores ni vocabulario", async () => {
    const p = await progreso(perfil.id);
    assert.equal(p.zona, DUBLIN, "zona por defecto");
    assert.equal(p.desde, null);
    assert.deepEqual(p.actividad.racha, { actual: 0, maxima: 0, hoy: false, ultimoDia: null });
    assert.equal(p.actividad.totalSesiones, 0, "la evaluación en curso no cuenta");
    assert.equal(p.actividad.totalMinutos, 0);
    assert.equal(p.actividad.dias.length, 90);
    assert.equal(p.actividad.dias.at(-1)?.dia, p.hoy);
    assert.equal(p.actividad.dias[0]?.dia, diaAntes(p.hoy, 89));
    assert.ok(p.actividad.dias.every((d) => d.sesiones === 0 && d.minutos === 0));
    assert.deepEqual(p.niveles, []);
    assert.equal(p.errores.activos, 0);
    assert.equal(p.errores.semanas.length, 1, "el perfil es de esta semana");
    assert.deepEqual(p.errores.semanas[0], { semana: p.errores.semanas[0]?.semana, activos: 0, superados: 0 });
    assert.equal(new Date(`${p.errores.semanas[0]?.semana}T00:00:00Z`).getUTCDay(), 1, "las semanas empiezan en lunes");
    assert.deepEqual(p.errores.categorias, []);
    assert.deepEqual(p.errores.superadosRecientes, []);
    assert.deepEqual(p.vocabulario.porEstado, { nueva: 0, aprendiendo: 0, repaso: 0, reaprendiendo: 0 });
    assert.equal(p.vocabulario.total, 0);
    assert.equal(p.vocabulario.tasaAcierto, null);
    assert.equal(p.vocabulario.repasosPorDia.length, 90);

    const { perfiles } = await json<{ perfiles: PerfilConRacha[] }>(await api.pedir("/api/perfiles", { cookie: lucia }));
    assert.deepEqual(perfiles[0]?.racha, { actual: 0, maxima: 0, hoy: false, ultimoDia: null });
  });

  describe("con datos sembrados", () => {
    let hoyNy = "";

    before(async () => {
      // El perfil se creó hace 120 días: la serie semanal de errores empieza ahí.
      await pool.query("UPDATE perfiles_idioma SET creado_en = now() - interval '120 days' WHERE id = $1", [perfil.id]);

      // Racha en Nueva York: días −10, −9 y −8 (isla de 3), y −2 a las 23:30 y −1 a las 00:30 (isla de 2, la actual).
      // Esas dos últimas caen el mismo día en UTC (de 04:30 a 05:30 UTC, o 03:30–04:30 en verano).
      for (const d of [10, 9, 8]) await sesion(perfil.id, await instante(NUEVA_YORK, d, "12:00"), 20);
      const s2 = await sesion(perfil.id, await instante(NUEVA_YORK, 2, "23:30"), 25);
      const s1 = await sesion(perfil.id, await instante(NUEVA_YORK, 1, "00:30"), 15);
      // Una fallida el día −3 no une las dos islas; una en curso hoy no cuenta como hecha.
      await sesion(perfil.id, await instante(NUEVA_YORK, 3, "12:00"), 30, "fallida");
      await sesion(perfil.id, new Date(Date.now() - 60_000), 0, "en_curso");

      await evaluacion(perfil.id, await instante(DUBLIN, 100, "12:00"), "A2");
      await evaluacion(perfil.id, await instante(DUBLIN, 60, "12:00"), "B1");
      await evaluacion(perfil.id, await instante(DUBLIN, 5, "12:00"), "B2");

      // Errores: uno activo de hace 20 días (3 apariciones), uno superado hace 3 días (visto hace 40) y uno activo
      // de hace 2 días (2 apariciones). Los dos activos son de la misma categoría.
      await error(perfil.id, "tiempos-verbales", "en.present-perfect", await instante(DUBLIN, 20, "12:00"), null, [
        { sesionId: s2, cuando: await instante(DUBLIN, 20, "12:00") },
        { sesionId: s2, cuando: await instante(DUBLIN, 15, "12:00") },
        { sesionId: s2, cuando: await instante(DUBLIN, 10, "12:00") },
      ]);
      await error(perfil.id, "preposiciones", "en.depend-on", await instante(DUBLIN, 40, "12:00"), await instante(DUBLIN, 3, "12:00"), [
        { sesionId: s1, cuando: await instante(DUBLIN, 40, "12:00") },
      ]);
      await error(perfil.id, "tiempos-verbales", "en.past-simple", await instante(DUBLIN, 2, "12:00"), null, [
        { sesionId: s1, cuando: await instante(DUBLIN, 2, "12:00") },
        { sesionId: s1, cuando: await instante(DUBLIN, 2, "13:00") },
      ]);

      // Vocabulario: tres tarjetas y cuatro repasos (tres aciertos, uno de hace 50 días).
      await tarjeta(perfil.id, "to roll out", "repaso", [
        { nota: 3, cuando: await instante(DUBLIN, 1, "12:00") },
        { nota: 3, cuando: await instante(DUBLIN, 50, "12:00") },
      ]);
      await tarjeta(perfil.id, "to look into", "repaso", [
        { nota: 4, cuando: await instante(DUBLIN, 1, "12:30") },
        { nota: 1, cuando: await instante(DUBLIN, 2, "12:00") },
      ]);
      await tarjeta(perfil.id, "to follow up", "nueva", []);

      hoyNy = (await pool.query<{ d: string }>("SELECT to_char((now() AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS d", [NUEVA_YORK])).rows[0]!.d;
    });

    it("racha en la zona del usuario: la medianoche de Nueva York separa dos días que en UTC son uno", async () => {
      const ny = await progreso(perfil.id, `?zona=${encodeURIComponent(NUEVA_YORK)}`);
      assert.equal(ny.zona, NUEVA_YORK);
      assert.equal(ny.hoy, hoyNy);
      assert.deepEqual(ny.actividad.racha, { actual: 2, maxima: 3, hoy: false, ultimoDia: diaAntes(hoyNy, 1) });
      assert.equal(ny.actividad.totalSesiones, 5, "ni la fallida ni la en curso");
      assert.equal(ny.actividad.totalMinutos, 3 * 20 + 25 + 15);
      const porDia = new Map(ny.actividad.dias.map((d) => [d.dia, d]));
      assert.deepEqual(porDia.get(diaAntes(hoyNy, 2)), { dia: diaAntes(hoyNy, 2), sesiones: 1, minutos: 25 });
      assert.deepEqual(porDia.get(diaAntes(hoyNy, 1)), { dia: diaAntes(hoyNy, 1), sesiones: 1, minutos: 15 });
      assert.equal(porDia.get(diaAntes(hoyNy, 3))?.sesiones, 0, "la fallida no cuenta");

      // En Dublín (UTC en invierno, UTC+1 en verano), las dos sesiones de la medianoche de Nueva York son del mismo día.
      const dublin = await progreso(perfil.id);
      assert.equal(dublin.actividad.racha.maxima, 3);
      assert.equal(dublin.actividad.dias.filter((d) => d.sesiones > 0).length, 4);
      assert.ok(dublin.actividad.dias.some((d) => d.sesiones === 2 && d.minutos === 40));
      assert.ok(dublin.actividad.racha.actual <= 1);

      // La lista de perfiles y el detalle llevan la misma racha, con la misma zona.
      const { perfiles } = await json<{ perfiles: PerfilConRacha[] }>(
        await api.pedir(`/api/perfiles?zona=${encodeURIComponent(NUEVA_YORK)}`, { cookie: lucia }),
      );
      assert.deepEqual(perfiles.find((p) => p.id === perfil.id)?.racha, ny.actividad.racha);
      const detalle = await json<{ racha: Racha }>(await api.pedir(`/api/perfiles/${perfil.id}?zona=${NUEVA_YORK}`, { cookie: lucia }));
      assert.deepEqual(detalle.racha, ny.actividad.racha);
    });

    it("niveles: todas las evaluaciones en orden; con `desde`, las del periodo y la última anterior", async () => {
      const todo = await progreso(perfil.id);
      assert.deepEqual(todo.niveles.map((n) => n.global), ["A2", "B1", "B2"]);
      assert.equal(todo.niveles[0]?.niveles.lectura, "A2");
      assert.equal(todo.niveles[0]?.niveles.comprension_oral, null);

      const desde = diaAntes(todo.hoy, 30);
      const periodo = await progreso(perfil.id, `?desde=${desde}`);
      assert.equal(periodo.desde, desde);
      assert.deepEqual(periodo.niveles.map((n) => n.global), ["B1", "B2"], "B1 es el nivel del que se partía");
    });

    it("errores: activos y superados ahora, serie semanal, categorías y superados recientes", async () => {
      const p = await progreso(perfil.id);
      assert.equal(p.errores.activos, 2);
      assert.equal(p.errores.superados, 1);

      const semanas = p.errores.semanas;
      assert.ok(semanas.length >= 17 && semanas.length <= 19, `${semanas.length} semanas desde la creación`);
      assert.deepEqual(semanas.map((s) => s.semana), [...semanas.map((s) => s.semana)].sort());
      assert.deepEqual({ activos: semanas.at(-1)?.activos, superados: semanas.at(-1)?.superados }, { activos: 2, superados: 1 });
      assert.deepEqual({ activos: semanas[0]?.activos, superados: semanas[0]?.superados }, { activos: 0, superados: 0 });
      // La semana de hace 25 días: solo el de preposiciones (visto hace 40), todavía activo.
      const hace25 = diaAntes(p.hoy, 25);
      const semana25 = semanas.filter((s) => s.semana <= hace25).at(-1);
      assert.deepEqual({ activos: semana25?.activos, superados: semana25?.superados }, { activos: 1, superados: 0 });

      assert.deepEqual(p.errores.categorias, [
        { categoria: "tiempos-verbales", apariciones: 5, errores: 2 },
        { categoria: "preposiciones", apariciones: 1, errores: 1 },
      ]);
      assert.deepEqual(
        p.errores.superadosRecientes.map((e) => ({ clave: e.clavePatron, categoria: e.categoria, veces: e.vecesVisto })),
        [{ clave: "en.depend-on", categoria: "preposiciones", veces: 1 }],
      );

      const periodo = await progreso(perfil.id, `?desde=${diaAntes(p.hoy, 30)}`);
      assert.deepEqual(periodo.errores.categorias, [{ categoria: "tiempos-verbales", apariciones: 5, errores: 2 }]);
      assert.ok(periodo.errores.semanas.length <= 6, "la serie empieza en la semana de `desde`");
      assert.equal(periodo.errores.activos, 2, "los recuentos de ahora no dependen del periodo");
      const sinSuperados = await progreso(perfil.id, `?desde=${diaAntes(p.hoy, 1)}`);
      assert.deepEqual(sinSuperados.errores.superadosRecientes, []);
    });

    it("vocabulario: tarjetas por estado, tasa de acierto (notas ≥ 3) y repasos por día", async () => {
      const p = await progreso(perfil.id);
      assert.equal(p.vocabulario.total, 3);
      assert.deepEqual(p.vocabulario.porEstado, { nueva: 1, aprendiendo: 0, repaso: 2, reaprendiendo: 0 });
      assert.equal(p.vocabulario.repasos, 4);
      assert.equal(p.vocabulario.aciertos, 3);
      assert.equal(p.vocabulario.tasaAcierto, 0.75);
      const ayer = p.vocabulario.repasosPorDia.find((d) => d.dia === diaAntes(p.hoy, 1));
      assert.deepEqual(ayer, { dia: diaAntes(p.hoy, 1), repasos: 2, aciertos: 2 });
      assert.deepEqual(p.vocabulario.repasosPorDia.find((d) => d.dia === diaAntes(p.hoy, 2)), { dia: diaAntes(p.hoy, 2), repasos: 1, aciertos: 0 });
      assert.equal(p.vocabulario.repasosPorDia.reduce((s, d) => s + d.repasos, 0), 4, "el de hace 50 días está dentro de los 90");

      const periodo = await progreso(perfil.id, `?desde=${diaAntes(p.hoy, 30)}`);
      assert.equal(periodo.vocabulario.repasos, 3);
      assert.equal(periodo.vocabulario.aciertos, 2);
      assert.equal(periodo.vocabulario.total, 3, "las tarjetas de ahora no dependen del periodo");
    });

    it("aislamiento: el progreso de otro usuario es 404 y el suyo no ve nada de esta", async () => {
      const ajeno = await api.pedir(`/api/perfiles/${perfil.id}/progreso`, { cookie: otra });
      assert.equal(ajeno.status, 404);
      assert.equal(((await ajeno.json()) as { error: { codigo: string } }).error.codigo, "no_encontrado");
      const suyo = await progreso(perfilOtra.id, "", otra);
      assert.equal(suyo.actividad.totalSesiones, 0);
      assert.equal(suyo.errores.activos, 0);
      assert.equal(suyo.vocabulario.total, 0);
      assert.deepEqual(suyo.niveles, []);
      const { perfiles } = await json<{ perfiles: PerfilConRacha[] }>(await api.pedir("/api/perfiles", { cookie: otra }));
      assert.deepEqual(perfiles.map((p) => p.id), [perfilOtra.id]);
      assert.equal(perfiles[0]?.racha.maxima, 0);
      assert.equal((await api.pedir(`/api/perfiles/${perfil.id}/progreso`)).status, 401, "sin sesión");
    });
  });

  it("valida `zona` y `desde`: 400 con el campo", async () => {
    for (const [query, campo] of [
      ["?zona=Marte%2FOlympus", "zona"],
      ["?zona=%2B01%3A00", "zona"],
      ["?zona=Europe%2FMadrid'%3B--", "zona"],
      ["?desde=2026-13-01", "desde"],
      ["?desde=ayer", "desde"],
    ] as const) {
      const r = await api.pedir(`/api/perfiles/${perfil.id}/progreso${query}`, { cookie: lucia });
      assert.equal(r.status, 400, query);
      const cuerpo = (await r.json()) as { error: { codigo: string; campos?: Record<string, string> } };
      assert.equal(cuerpo.error.codigo, "datos_invalidos");
      assert.ok(cuerpo.error.campos?.[campo], query);
    }
    assert.equal((await api.pedir("/api/perfiles?zona=Hora%2FInventada", { cookie: lucia })).status, 400);
    assert.equal((await api.pedir(`/api/perfiles/${perfil.id}?zona=Hora%2FInventada`, { cookie: lucia })).status, 400);
  });
});
