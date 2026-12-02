#!/usr/bin/env node
// Crea una invitación para registrarse en LTECH desde la consola, sin la web (ADR 0016). La crea dentro del
// contenedor `api` de Docker Compose, que es quien llega a la base de datos, y escribe el enlace para registrarse.
//
//   node scripts/crear-invitacion.mjs [--correo ana@ejemplo.com] [--dias 7] [--url https://ltech.ejemplo]
//   node scripts/crear-invitacion.mjs --dev ...      con compose.dev.yaml (la API con tsx, sin dist/)
//   node scripts/crear-invitacion.mjs --ayuda
//
// Usa el proyecto de Compose de siempre (ltech) o el de COMPOSE_PROJECT_NAME. Equivale a:
//   docker compose exec api node dist/crear-invitacion.js [opciones]
// Sin Docker (la API con npm run dev): en api/, con DATABASE_URL puesta,  npx tsx src/cli/crear-invitacion.ts [opciones]
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argumentos = process.argv.slice(2);
const dev = argumentos.includes("--dev");
const opciones = argumentos.filter((a) => a !== "--dev");

const compose = dev ? ["compose", "-f", "compose.yaml", "-f", "compose.dev.yaml"] : ["compose"];
const orden = dev ? ["npx", "tsx", "src/cli/crear-invitacion.ts"] : ["node", "dist/crear-invitacion.js"];

// -T: sin terminal, para que funcione igual desde un script. Sin shell: las opciones van tal cual, sin interpretar.
const r = spawnSync("docker", [...compose, "exec", "-T", "api", ...orden, ...opciones], { cwd: raiz, stdio: "inherit" });
if (r.error) {
  console.error(`No se ha podido ejecutar docker: ${r.error.message}. ¿Está Docker instalado y en marcha?`);
  process.exit(1);
}
if (r.status !== 0 && r.status !== 1) {
  console.error("No se ha podido crear la invitación. Comprueba que el contenedor api está en marcha: docker compose ps");
}
process.exit(r.status ?? 1);
