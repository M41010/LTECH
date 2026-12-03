#!/usr/bin/env node
// Prueba en un minuto el proveedor de IA real (Anthropic u Ollama) con el mismo adaptador que usa la API: UNA
// llamada de conversación y UNA salida estructurada; escribe el modelo, la latencia y los tokens. Cuesta céntimos
// con Anthropic (dos respuestas cortas con esfuerzo low). No toca la base de datos. Sin dependencias.
//
//   node scripts/probar-ia.mjs                       en este equipo, con el tsx de api/ (antes: cd api; npm ci)
//   node scripts/probar-ia.mjs --docker              dentro del contenedor api en marcha: su misma configuración
//   node scripts/probar-ia.mjs --docker --dev        igual, con compose.dev.yaml (la API con tsx, sin dist/)
//   node scripts/probar-ia.mjs --todos-los-esquemas  además, los otros cuatro esquemas (una llamada por esquema)
//
// Proveedor: IA_PROVEEDOR=ollama (con OLLAMA_MODELO y OLLAMA_URL) → Ollama; si no, ANTHROPIC_API_KEY → Anthropic
// (IA_MODELO, por defecto claude-opus-5-5). En este equipo se leen del entorno y, si existe, de .env (lo que ya esté
// en el entorno manda). Sale con 0 si todo va bien y con 1 si algo falla, con la respuesta del proveedor.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argumentos = process.argv.slice(2);

if (argumentos.includes("--ayuda") || argumentos.includes("-h")) {
  console.log("node scripts/probar-ia.mjs [--docker [--dev]] [--todos-los-esquemas]  (ver la cabecera del script)");
  process.exit(0);
}

const opciones = argumentos.filter((a) => a === "--todos-los-esquemas");
let r;
if (argumentos.includes("--docker")) {
  const dev = argumentos.includes("--dev");
  const compose = dev ? ["compose", "-f", "compose.yaml", "-f", "compose.dev.yaml"] : ["compose"];
  const orden = dev ? ["npx", "tsx", "src/cli/probar-ia.ts"] : ["node", "dist/probar-ia.js"];
  // -T: sin terminal. Sin shell: las opciones van tal cual.
  r = spawnSync("docker", [...compose, "exec", "-T", "api", ...orden, ...opciones], { cwd: raiz, stdio: "inherit" });
  if (r.error) {
    console.error(`No se ha podido ejecutar docker: ${r.error.message}. ¿Está Docker instalado y en marcha?`);
    process.exit(1);
  }
} else {
  const api = join(raiz, "api");
  if (!existsSync(join(api, "node_modules", "tsx"))) {
    console.error("Faltan las dependencias de la API: ejecuta «npm ci» en api/ y repite (o usa --docker).");
    process.exit(1);
  }
  const env = existsSync(join(raiz, ".env")) ? [`--env-file=${join(raiz, ".env")}`] : [];
  r = spawnSync(process.execPath, [...env, "--import", "tsx", "src/cli/probar-ia.ts", ...opciones], { cwd: api, stdio: "inherit" });
}
process.exit(r.status ?? 1);
