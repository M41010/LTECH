#!/usr/bin/env node
// Prueba de humo de principio a fin, a través de la web (rewrite /api/*), contra un stack levantado:
// registro → perfil de inglés → evaluación inicial → conversación por SSE → análisis → errores.
// Node sin dependencias.
//
//   node scripts/prueba-humo.mjs [URL_WEB]          (por defecto http://127.0.0.1:3300)
//
// Crea una cuenta: úsalo contra un stack desechable, no contra el tuyo (el registro se cierra tras la
// primera cuenta). Por ejemplo, con un proyecto aparte y sus volúmenes borrados al final:
//   docker compose -p ltech-humo --env-file .env.humo up -d --build --wait
//   node scripts/prueba-humo.mjs http://127.0.0.1:3301
//   docker compose -p ltech-humo down -v
const BASE = (process.argv[2] ?? "http://127.0.0.1:3300").replace(/\/$/, "");
let cookie = "";

function falla(mensaje) {
  console.error(`✘ ${mensaje}`);
  process.exit(1);
}

async function api(metodo, ruta, cuerpo) {
  const respuesta = await fetch(`${BASE}/api${ruta}`, {
    method: metodo,
    headers: {
      Origin: BASE,
      ...(cuerpo ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const nueva = respuesta.headers.get("set-cookie");
  if (nueva) cookie = nueva.split(";")[0];
  return respuesta;
}

async function json(metodo, ruta, cuerpo, esperado = [200, 201]) {
  const r = await api(metodo, ruta, cuerpo);
  const texto = await r.text();
  if (!esperado.includes(r.status)) falla(`${metodo} ${ruta} → ${r.status}: ${texto.slice(0, 300)}`);
  return texto ? JSON.parse(texto) : null;
}

/** Envía un mensaje y lee el SSE hasta `fin` o `error`. */
async function conversar(sesionId, contenido) {
  const r = await api("POST", `/sesiones/${sesionId}/mensajes`, { contenido });
  if (r.status !== 200) falla(`mensaje → ${r.status}: ${(await r.text()).slice(0, 300)}`);
  if (!r.headers.get("content-type")?.includes("text/event-stream")) falla("la respuesta no es text/event-stream");
  const texto = await r.text();
  const eventos = texto
    .split(/\n\n/)
    .filter(Boolean)
    .map((bloque) => ({
      evento: /^event: (.*)$/m.exec(bloque)?.[1],
      datos: JSON.parse(/^data: (.*)$/m.exec(bloque)?.[1] ?? "null"),
    }));
  const deltas = eventos.filter((e) => e.evento === "delta").length;
  const final = eventos.at(-1);
  if (final?.evento !== "fin") falla(`el SSE no terminó en fin: ${JSON.stringify(final)}`);
  return { deltas, tutor: final.datos.mensajeTutor.contenido };
}

const correo = `humo-${Date.now()}@ejemplo.test`;
const contrasena = "Ornitorrinco-Saltarin-77";

const salud = await json("GET", "/salud");
console.log(`✔ salud: ${salud.estado}`);

const { abierto } = await json("GET", "/auth/estado-registro");
if (!abierto) falla("el registro está cerrado: ¿es un stack desechable?");
await json("POST", "/auth/registro", { correo, nombre: "Prueba de humo", contrasena });
console.log("✔ registro y sesión iniciada");

const { idiomas } = await json("GET", "/idiomas");
console.log(`✔ idiomas: ${idiomas.map((i) => i.codigo).join(", ")}`);

const { perfil, sesion: evaluacion } = await json("POST", "/perfiles", { idioma: "en" });
console.log(`✔ perfil de inglés (${perfil.modo}); evaluación ${evaluacion.id}`);

for (const frase of [
  "Hi! I live in Ireland since 2019 and I work in cybersecurity.",
  "Yesterday I have been to a meeting where we discussed about the audit results.",
]) {
  const { deltas } = await conversar(evaluacion.id, frase);
  console.log(`✔ evaluación: respuesta en ${deltas} trozos`);
}
const finEvaluacion = await json("POST", `/sesiones/${evaluacion.id}/finalizar`);
console.log(`✔ evaluación finalizada: ${JSON.stringify(finEvaluacion.evaluacion?.niveles)}`);

const { sesion } = await json("POST", "/sesiones", { perfilId: perfil.id, tipo: "conversacion" });
for (const frase of [
  "I'm agree that automation is important, but depends of the context.",
  "Last week I explained to my boss the vulnerabilities that we found it.",
]) {
  const { deltas, tutor } = await conversar(sesion.id, frase);
  console.log(`✔ conversación: ${deltas} trozos («${tutor.slice(0, 60)}…»)`);
}
const { analisis } = await json("POST", `/sesiones/${sesion.id}/finalizar`);
console.log(`✔ análisis: ${analisis.errores.length} errores, ${analisis.expresionesNuevas.length} expresiones`);

const { errores } = await json("GET", `/perfiles/${perfil.id}/errores?estado=activo`);
const detalle = await json("GET", `/perfiles/${perfil.id}`);
console.log(`✔ errores activos guardados: ${errores.length}; vocabulario pendiente: ${detalle.vocabularioPendiente}`);

await json("POST", "/auth/salir", undefined, [204]);
const r = await api("GET", "/auth/yo");
if (r.status !== 401) falla(`tras salir, /auth/yo debería dar 401 y da ${r.status}`);
console.log("✔ salir");
console.log("\nPrueba de humo superada.");
