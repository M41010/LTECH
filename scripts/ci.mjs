#!/usr/bin/env node
// Comprobaciones de integración continua de LTECH, las mismas en local y en GitHub Actions.
// Node sin dependencias; funciona en Windows (PowerShell o Git Bash) y en Linux.
//
//   node scripts/ci.mjs                todas las carpetas
//   node scripts/ci.mjs web api        solo esas carpetas
//   node scripts/ci.mjs --api-db       además, las pruebas de la API con PostgreSQL real (compose.test.yaml)
//
// Las pruebas de la API que necesitan base de datos solo corren si TEST_DATABASE_URL está definida (en la CI
// lo está, y `npm test` de api ya las incluye); si no, se saltan. --api-db las lanza en Docker, en el proyecto de
// Compose `ltech-test`; para correr dos a la vez sin pisarse, cambia el nombre con COMPOSE_PROJECT_NAME.
//
// Cada carpeta de Node tiene en su package.json los scripts `lint`, `tipos` y `test` (y web, `nucleo`).
// Una carpeta sin package.json se salta. Si no tiene node_modules, se instala con `npm ci`.
// voz/ es Python con uv: `uv sync --frozen`, ruff (lint y formato) y pytest sin la marca `modelos` (no
// descarga modelos; la prueba de ida y vuelta se corre aparte, ver voz/README.md).
// Sale con código 1 si falla algún paso; al final muestra un resumen.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const enWindows = process.platform === "win32";
const args = process.argv.slice(2);

if (args.includes("--ayuda") || args.includes("-h")) {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 11).join("\n"));
  process.exit(0);
}

const CARPETAS = {
  web: ["lint", "tipos", "nucleo", "test"],
  api: ["lint", "tipos", "test"],
  movil: ["lint", "tipos", "test"],
  voz: "python",
};

// Pasos de una carpeta de Python (uv). Si falla `uv sync`, el resto no se intenta.
const PASOS_PYTHON = [
  ["uv sync", ["sync", "--frozen"]],
  ["ruff check", ["run", "--frozen", "ruff", "check", "."]],
  ["ruff format --check", ["run", "--frozen", "ruff", "format", "--check", "."]],
  ["pytest", ["run", "--frozen", "pytest", "-q"]],
];

const pedidas = args.filter((a) => !a.startsWith("--"));
const desconocidas = pedidas.filter((c) => !(c in CARPETAS));
if (desconocidas.length) {
  console.error(`Carpetas desconocidas: ${desconocidas.join(", ")}. Válidas: ${Object.keys(CARPETAS).join(", ")}.`);
  process.exit(2);
}
const carpetas = pedidas.length ? pedidas : Object.keys(CARPETAS);
const resultados = [];

function ejecutar(etiqueta, cwd, comando, argumentos, env = {}) {
  console.log(`\n▶ ${etiqueta}`);
  const inicio = Date.now();
  const r = spawnSync(comando, argumentos, {
    cwd,
    stdio: "inherit",
    shell: enWindows,
    env: { ...process.env, ...env },
  });
  const ok = r.status === 0;
  resultados.push({ etiqueta, ok, segundos: ((Date.now() - inicio) / 1000).toFixed(1) });
  return ok;
}

function carpetaPython(carpeta, dir) {
  if (!existsSync(join(dir, "pyproject.toml"))) {
    console.log(`\n· ${carpeta}: sin pyproject.toml, se salta.`);
    return;
  }
  if (spawnSync("uv", ["--version"], { stdio: "ignore", shell: enWindows }).status !== 0) {
    console.log(`\n· ${carpeta}: falta uv. Instálalo: https://docs.astral.sh/uv/getting-started/installation/`);
    resultados.push({ etiqueta: `${carpeta}: uv (no está instalado)`, ok: false, segundos: "0.0" });
    return;
  }
  for (const [nombre, argumentos] of PASOS_PYTHON) {
    if (!ejecutar(`${carpeta}: ${nombre}`, dir, "uv", argumentos) && nombre === "uv sync") return;
  }
}

for (const carpeta of carpetas) {
  const dir = join(raiz, carpeta);
  if (CARPETAS[carpeta] === "python") {
    carpetaPython(carpeta, dir);
    continue;
  }
  const paquete = join(dir, "package.json");
  if (!existsSync(paquete)) {
    console.log(`\n· ${carpeta}: sin package.json, se salta.`);
    continue;
  }
  const scripts = JSON.parse(readFileSync(paquete, "utf8")).scripts ?? {};
  if (!existsSync(join(dir, "node_modules")) && !ejecutar(`${carpeta}: npm ci`, dir, "npm", ["ci"])) continue;
  for (const paso of CARPETAS[carpeta]) {
    if (!(paso in scripts)) {
      console.log(`\n· ${carpeta}: no tiene el script «${paso}».`);
      resultados.push({ etiqueta: `${carpeta}: ${paso} (falta el script)`, ok: false, segundos: "0.0" });
      continue;
    }
    ejecutar(`${carpeta}: npm run ${paso}`, dir, "npm", ["run", paso]);
  }
}

if (args.includes("--api-db") && !process.env.TEST_DATABASE_URL) {
  ejecutar("api: pruebas con PostgreSQL (compose.test.yaml)", raiz, "docker", [
    "compose", "-f", "compose.test.yaml", "run", "--rm", "--build", "api-test",
  ]);
  spawnSync("docker", ["compose", "-f", "compose.test.yaml", "down", "-v"], { cwd: raiz, stdio: "ignore", shell: enWindows });
}

console.log("\nResumen");
for (const r of resultados) console.log(`  ${r.ok ? "✔" : "✘"} ${r.etiqueta} (${r.segundos} s)`);
const fallos = resultados.filter((r) => !r.ok).length;
console.log(fallos ? `\n${fallos} paso(s) han fallado.` : "\nTodo correcto.");
process.exit(fallos ? 1 : 0);
