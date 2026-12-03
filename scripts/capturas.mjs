#!/usr/bin/env node
// Capturas de pantalla del README (docs/capturas/*.png) con datos de demostración, contra un stack desechable.
// Node sin dependencias (Playwright va en e2e/); funciona en Windows (PowerShell o Git Bash) y en Linux.
//
//   node scripts/capturas.mjs                      construye el stack, siembra los datos, hace las capturas y lo borra
//   CAPTURAS_PUERTO=3305 node scripts/capturas.mjs la web en otro puerto (por defecto 3304)
//
// El stack es el de las pruebas de extremo a extremo (scripts/stack-desechable.mjs) en su propio proyecto de Compose,
// `ltech-capturas`, con IA_PROVEEDOR=falso: las respuestas del tutor y los análisis son los fijos del proveedor falso.
// Los datos se crean por la API como lo haría la web (una cuenta ficticia, inglés con evaluación, conversaciones sobre
// trabajo de ciberseguridad, una reevaluación y repasos de tarjetas; italiano con evaluación y lecciones). Después, solo
// en esa base de datos desechable, se reparten las fechas por las últimas cinco semanas para que el progreso tenga
// historia. Las capturas las hace e2e/capturas/capturas.spec.ts (config e2e/capturas.config.ts). Al terminar, pase lo
// que pase, se borra el stack con sus volúmenes e imágenes.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { carpetaE2e, crearStackDesechable, ejecutar, prepararPlaywright, raiz } from "./stack-desechable.mjs";

const args = process.argv.slice(2);
if (args.includes("--ayuda") || args.includes("-h")) {
  console.log(
    "Uso: node scripts/capturas.mjs\n" +
      "Levanta un stack desechable (proyecto ltech-capturas) en el puerto 3304 (o CAPTURAS_PUERTO), siembra datos de\n" +
      "demostración, guarda las capturas en docs/capturas/ y borra el stack.",
  );
  process.exit(0);
}

const stack = crearStackDesechable({ proyecto: "ltech-capturas", puerto: process.env.CAPTURAS_PUERTO ?? "3304" });
const ARCHIVO_ESTADO = join(carpetaE2e, ".estado", "capturas.json");

// Una persona claramente ficticia, con un dominio reservado para pruebas (RFC 2606).
const DEMO = { nombre: "Alex Demo", correo: "alex.demo@example.test", contrasena: "Tortuga-Voladora-Azul-2026" };
const SEGUNDA = { nombre: "Sam Demo", correo: "sam.demo@example.test", contrasena: "Pinguino-Patinador-Rojo-2026" };

/** Cliente mínimo de la API con la cookie de sesión de la web y el `Origin` que pide para cambiar datos. */
function cliente() {
  let cookie = "";
  return async function pedir(metodo, ruta, cuerpo) {
    const r = await fetch(`${stack.base}/api${ruta}`, {
      method: metodo,
      headers: {
        Origin: stack.base,
        ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const nueva = r.headers.getSetCookie().find((c) => c.startsWith("ltech_sesion="));
    if (nueva) cookie = nueva.split(";")[0];
    const texto = await r.text();
    if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status}: ${texto.slice(0, 300)}`);
    // Un turno del chat responde por SSE: tiene que acabar en `fin`, no en `error`.
    if ((r.headers.get("content-type") ?? "").includes("text/event-stream")) {
      if (!texto.includes("event: fin")) throw new Error(`${metodo} ${ruta}: el turno no ha terminado bien.`);
      return null;
    }
    return texto ? JSON.parse(texto) : null;
  };
}

// Lo que dice el alumno en cada sesión: trabajo de ciberseguridad, con los tropiezos típicos de un hispanohablante.
const EVALUACION_INGLES = [
  "Hi! I'm Alex. I live in Dublin since 2021 and I work as a security analyst in a fintech company.",
  "Yesterday I have been in a meeting where we discussed about the results of the last penetration test.",
  "I would like to sound more natural in meetings and to prepare me for senior job interviews.",
];
const CONVERSACIONES_INGLES = [
  ["This week I'm working in the incident response playbook for ransomware.", "We need to define who takes the decision to isolate the servers.", "I think the most difficult is the communication with the management."],
  ["Today I explained to my team how works the new SIEM rules.", "Some colleagues were sceptical because there are too many false positives.", "We agreed to tune them during two weeks before to enable the alerts."],
  ["I'm agree that automation is important, but depends of the context.", "For example, we automated the phishing triage with a Python script.", "Now the analysts spend less time in repetitive tasks."],
  ["Last week I explained to my boss the vulnerabilities that we found it.", "The most critical was an outdated library in the payments API.", "We rolled out the patch in two days, which was a record for us."],
  ["I have a job interview next month for a senior position.", "They will ask me about threat modelling and cloud security.", "Can you help me to answer the question about my biggest failure?"],
  ["This morning we had a tabletop exercise about a data breach.", "I was the responsible of coordinating the legal and the PR teams.", "It was stressful but we learned a lot about our weak points."],
  ["I'm reviewing the access policies of our AWS accounts.", "Many users have more permissions than they actually need.", "I proposed to apply the principle of least privilege gradually."],
  ["Today I gave a short talk about MFA fatigue attacks.", "People asked me many questions, so I think it went well.", "Next time I want to explain it with less slides and more examples."],
  ["We are preparing the ISO 27001 audit for the next quarter.", "My task is to collect the evidences of the access reviews.", "Honestly, the documentation part is the most boring for me."],
  ["Yesterday I mentored a junior analyst for the first time.", "I showed him how to look into a suspicious login step by step.", "He was very motivated, and I enjoyed explaining things."],
];
const REEVALUACION_INGLES = [
  "Hello again! In the last month I have been working on our incident response process.",
  "I read an article about remote work and I think it's a double-edged sword for security teams.",
];
const EVALUACION_ITALIANO = ["Ciao! Mi chiamo Alex. Sono spagnolo e abito a Dublino.", "Studio l'italiano perché ho voglia di viaggiare in Italia."];
const LECCIONES_ITALIANO = [
  ["Io mi chiamo Alex. Tu sei italiano? Buongiorno!", "Ciao Giulia, mi chiamo Alex. Sono spagnolo, di Valencia."],
  ["Ieri ho andato al mercato con un'amica.", "Abbiamo comprato frutta e poi abbiamo fatto una passeggiata."],
];

async function conversar(pedir, sesionId, frases) {
  for (const contenido of frases) await pedir("POST", `/sesiones/${sesionId}/mensajes`, { contenido });
  await pedir("POST", `/sesiones/${sesionId}/finalizar`);
}

/** Crea la cuenta y todo lo demás por la API. Devuelve los ids y el calendario de fechas que se aplica después. */
async function sembrar() {
  const pedir = cliente();
  await pedir("POST", "/auth/registro", { nombre: DEMO.nombre, correo: DEMO.correo, contrasena: DEMO.contrasena });

  // Calendario: [id de sesión, días atrás]. En el orden en que se crean, que es el de las fechas.
  const plan = [];

  console.log("· inglés: evaluación inicial");
  const ingles = await pedir("POST", "/perfiles", { idioma: "en" });
  const perfilIngles = ingles.perfil.id;
  await conversar(pedir, ingles.sesion.id, EVALUACION_INGLES);
  plan.push([ingles.sesion.id, 34]);

  // Una por conversación; las tres últimas, en días seguidos hasta ayer: una racha viva.
  const diasConversaciones = [31, 27, 23, 20, 16, 13, 9, 3, 2, 1];
  let sesionResumen = "";
  for (const [i, frases] of CONVERSACIONES_INGLES.entries()) {
    // La reevaluación, entre la séptima conversación y la octava (hace 6 días).
    if (i === 7) {
      console.log("· inglés: reevaluación");
      const { sesion } = await pedir("POST", "/sesiones", { perfilId: perfilIngles, tipo: "evaluacion" });
      await conversar(pedir, sesion.id, REEVALUACION_INGLES);
      plan.push([sesion.id, 6]);
    }
    console.log(`· inglés: conversación ${i + 1} de ${CONVERSACIONES_INGLES.length}`);
    const { sesion } = await pedir("POST", "/sesiones", { perfilId: perfilIngles, tipo: "conversacion" });
    await conversar(pedir, sesion.id, frases);
    plan.push([sesion.id, diasConversaciones[i]]);
    sesionResumen = sesion.id;
  }

  console.log("· italiano: evaluación inicial y dos lecciones");
  const italiano = await pedir("POST", "/perfiles", { idioma: "it" });
  const perfilItaliano = italiano.perfil.id;
  await conversar(pedir, italiano.sesion.id, EVALUACION_ITALIANO);
  plan.push([italiano.sesion.id, 12]);
  for (const [i, frases] of LECCIONES_ITALIANO.entries()) {
    const { sesion } = await pedir("POST", "/sesiones", { perfilId: perfilItaliano, tipo: "leccion" });
    await conversar(pedir, sesion.id, frases);
    plan.push([sesion.id, [11, 5][i]]);
  }

  console.log("· repasos de tarjetas");
  const notas = [3, 3, 4, 2, 3, 4];
  for (const [perfilId, cuantos] of [[perfilIngles, notas.length], [perfilItaliano, 3]]) {
    const { tarjetas } = await pedir("GET", `/perfiles/${perfilId}/tarjetas?porPagina=100`);
    for (const tarjeta of tarjetas) {
      let vence = tarjeta.vence;
      for (const nota of notas.slice(0, cuantos)) {
        const r = await pedir("POST", `/tarjetas/${tarjeta.id}/repaso`, { nota, venceVisto: vence });
        vence = r.tarjeta.vence;
      }
    }
  }

  console.log("· administración: una segunda cuenta con invitación y una invitación pendiente");
  const { token } = await pedir("POST", "/admin/invitaciones", { correo: SEGUNDA.correo });
  await cliente()("POST", "/auth/registro", { ...SEGUNDA, invitacion: token });
  await pedir("POST", "/admin/invitaciones", { correo: "jordan.demo@example.test", dias: 7 });

  return { perfilIngles, perfilItaliano, sesionResumen, plan };
}

const uuid = (texto) => {
  if (!/^[0-9a-f-]{36}$/i.test(texto)) throw new Error(`Id no válido: ${texto}`);
  return `'${texto}'`;
};

/**
 * Reparte las fechas de lo sembrado por las últimas semanas (sesiones, mensajes, análisis, evaluaciones, errores,
 * tarjetas y repasos), como si se hubiera usado la aplicación un día sí y otro no. Solo en la base de datos desechable.
 */
function repartirFechas({ plan }) {
  const minutos = [16, 22, 18, 25, 14, 20, 27, 19, 23, 17, 21, 15, 24, 18, 26, 20];
  const filas = plan.map(([id, dias], i) => `(${uuid(id)}, current_date - ${dias} + time '18:00' + interval '${(i * 13) % 50} minutes', ${minutos[i % minutos.length]})`);
  stack.sql(`
BEGIN;
CREATE TEMP TABLE plan (sesion_id uuid PRIMARY KEY, inicio timestamptz NOT NULL, minutos integer NOT NULL);
INSERT INTO plan VALUES ${filas.join(",\n  ")};

UPDATE mensajes_sesion m
SET creado_en = p.inicio + make_interval(secs => m.orden * p.minutos * 60.0
      / greatest(1, (SELECT max(x.orden) FROM mensajes_sesion x WHERE x.sesion_id = m.sesion_id)))
FROM plan p WHERE m.sesion_id = p.sesion_id;
UPDATE analisis_sesion a SET creado_en = p.inicio + make_interval(mins => p.minutos) FROM plan p WHERE a.sesion_id = p.sesion_id;
UPDATE evaluaciones e SET creada_en = p.inicio + make_interval(mins => p.minutos) FROM plan p WHERE e.sesion_id = p.sesion_id;
UPDATE apariciones_error a SET creada_en = p.inicio + make_interval(mins => p.minutos) FROM plan p WHERE a.sesion_id = p.sesion_id;
UPDATE tarjetas_vocabulario t SET creada_en = p.inicio + make_interval(mins => p.minutos) FROM plan p WHERE t.sesion_origen_id = p.sesion_id;
UPDATE sesiones s
SET iniciada_en = p.inicio, finalizada_en = p.inicio + make_interval(mins => p.minutos), duracion_segundos = p.minutos * 60
FROM plan p WHERE s.id = p.sesion_id;

UPDATE errores e SET primera_vez = a.primera, ultima_vez = a.ultima
FROM (SELECT error_id, min(creada_en) AS primera, max(creada_en) AS ultima FROM apariciones_error GROUP BY error_id) a
WHERE e.id = a.error_id;

-- Repasos: el primero el día en que nació la tarjeta y los demás cada vez más espaciados, nunca en el futuro.
UPDATE repasos_tarjeta r
SET repasada_en = least(t.creada_en + make_interval(days => (ARRAY[0, 1, 4, 10, 18, 27])[n.n::integer], mins => 40 + n.n::integer * 7), now() - interval '3 hours')
FROM (SELECT id, row_number() OVER (PARTITION BY tarjeta_id ORDER BY repasada_en, id) AS n FROM repasos_tarjeta) n,
     tarjetas_vocabulario t
WHERE r.id = n.id AND t.id = r.tarjeta_id AND n.n <= 6;
UPDATE tarjetas_vocabulario t SET ultimo_repaso = r.ultimo
FROM (SELECT tarjeta_id, max(repasada_en) AS ultimo FROM repasos_tarjeta GROUP BY tarjeta_id) r WHERE t.id = r.tarjeta_id;
-- Una tarjeta de inglés toca hoy, para la captura del repaso.
UPDATE tarjetas_vocabulario SET vence = now() - interval '2 hours' WHERE lower(expresion) = 'to roll out';

UPDATE perfiles_idioma pi SET creado_en = s.primera - interval '5 minutes',
  fecha_ultima_evaluacion = (SELECT max(e.creada_en) FROM evaluaciones e WHERE e.perfil_id = pi.id)
FROM (SELECT perfil_id, min(iniciada_en) AS primera FROM sesiones GROUP BY perfil_id) s WHERE pi.id = s.perfil_id;
UPDATE progreso_curriculo pc SET actualizado_en = least(pc.actualizado_en, now() - interval '5 days');
UPDATE usuarios u SET creado_en = coalesce((SELECT min(creado_en) FROM perfiles_idioma WHERE usuario_id = u.id), now() - interval '20 days') - interval '10 minutes';
-- La invitación ya usada, del día antes de que se diera de alta quien la usó.
UPDATE invitaciones i SET creada_en = u.creado_en - interval '1 day', caduca_en = u.creado_en + interval '6 days', usada_en = u.creado_en
FROM usuarios u WHERE i.usada_por = u.id;
UPDATE usuarios SET ultimo_uso = now() - interval '2 days 3 hours' WHERE correo = '${SEGUNDA.correo}';
COMMIT;
`);
}

let codigo = 1;
try {
  prepararPlaywright();
  await stack.levantar();
  console.log("\n▶ Sembrando los datos de demostración por la API");
  const sembrado = await sembrar();
  console.log("\n▶ Repartiendo las fechas por las últimas semanas (solo en el stack desechable)");
  repartirFechas(sembrado);
  mkdirSync(dirname(ARCHIVO_ESTADO), { recursive: true });
  writeFileSync(
    ARCHIVO_ESTADO,
    JSON.stringify({ correo: DEMO.correo, contrasena: DEMO.contrasena, perfilIngles: sembrado.perfilIngles, perfilItaliano: sembrado.perfilItaliano, sesionResumen: sembrado.sesionResumen }, null, 2),
  );
  codigo = ejecutar("Playwright: capturas", "npx", ["playwright", "test", "--config", "capturas.config.ts"], {
    cwd: carpetaE2e,
    env: { ...process.env, E2E_URL: stack.base, CAPTURAS_DIR: join(raiz, "docs", "capturas") },
  });
  if (codigo !== 0) {
    console.log("\nRegistro de la API (últimas líneas):");
    stack.registro("api", 60);
  }
} catch (error) {
  console.error(`\n✘ ${error instanceof Error ? error.message : error}`);
  codigo = 1;
} finally {
  stack.recoger();
}
console.log(codigo === 0 ? "\nCapturas guardadas en docs/capturas/." : "\nNo se han podido hacer las capturas.");
process.exit(codigo);
