#!/usr/bin/env node
// Pruebas de extremo a extremo en el navegador (Playwright, carpeta e2e/) contra un stack desechable.
// Node sin dependencias; funciona en Windows (PowerShell o Git Bash) y en Linux.
//
//   node scripts/e2e.mjs                   construye el stack, corre todas las pruebas y lo borra
//   node scripts/e2e.mjs --headed          lo que va detrás se pasa a `playwright test` (aquí, ver el navegador)
//   E2E_PUERTO=3304 node scripts/e2e.mjs   la web en otro puerto (por defecto 3303)
//
// El stack va en el proyecto de Compose `ltech-e2e`, con sus propias imágenes (ltech-e2e-web, ltech-e2e-api) y sus
// volúmenes: no toca el stack `ltech` (3300) ni sus imágenes. Usa IA_PROVEEDOR=falso (respuestas fijas, sin red),
// sin voz (VOZ_URL vacía) y un archivo de entorno temporal con secretos aleatorios. Al terminar, pase lo que pase:
// `down -v`, borra las dos imágenes y el archivo de entorno. Sale con el código de Playwright.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const carpetaE2e = join(raiz, "e2e");
const enWindows = process.platform === "win32";
const args = process.argv.slice(2);

if (args.includes("--ayuda") || args.includes("-h")) {
  console.log(
    "Uso: node scripts/e2e.mjs [argumentos de playwright test]\n" +
      "Levanta un stack desechable (proyecto ltech-e2e) en el puerto 3303 (o E2E_PUERTO), corre las pruebas de e2e/ y lo borra.",
  );
  process.exit(0);
}

const PROYECTO = "ltech-e2e";
const IMAGENES = ["ltech-e2e-web", "ltech-e2e-api"];
const puerto = process.env.E2E_PUERTO ?? "3303";
const base = `http://127.0.0.1:${puerto}`;

// Archivo de entorno y archivo que cambia el nombre de las imágenes, en una carpeta temporal propia.
const temporal = mkdtempSync(join(tmpdir(), "ltech-e2e-"));
const archivoEnv = join(temporal, "e2e.env");
const archivoImagenes = join(temporal, "imagenes.yaml");
writeFileSync(
  archivoEnv,
  [
    `POSTGRES_PASSWORD=${randomBytes(24).toString("base64url")}`,
    `POSTGRES_APP_PASSWORD=${randomBytes(24).toString("base64url")}`,
    // 32 bytes en base64, como pide la API (ADR 0003).
    `CLAVE_CIFRADO=${randomBytes(32).toString("base64")}`,
    "IA_PROVEEDOR=falso",
    // Sin voz: /api/capacidades dice que no hay y la web no enseña el micrófono.
    "VOZ_URL=",
    // Cerrado: la primera cuenta (admin) se crea sin código y la segunda necesita una invitación.
    "REGISTRO_ABIERTO=0",
    "TOKEN_PRIMERA_CUENTA=",
    "COOKIE_SEGURA=0",
    `WEB_PORT=${puerto}`,
    `ORIGENES_PERMITIDOS=http://127.0.0.1:${puerto},http://localhost:${puerto}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
writeFileSync(
  archivoImagenes,
  `services:\n  web:\n    image: ${IMAGENES[0]}\n  api:\n    image: ${IMAGENES[1]}\n`,
);

const compose = ["compose", "-p", PROYECTO, "-f", join(raiz, "compose.yaml"), "-f", archivoImagenes, "--env-file", archivoEnv];

function ejecutar(etiqueta, comando, argumentos, opciones = {}) {
  console.log(`\n▶ ${etiqueta}`);
  const r = spawnSync(comando, argumentos, { cwd: raiz, stdio: "inherit", shell: enWindows, ...opciones });
  return r.status ?? 1;
}

let recogido = false;
function recoger() {
  if (recogido) return;
  recogido = true;
  console.log("\n▶ Borrando el stack desechable");
  spawnSync("docker", [...compose, "down", "-v", "--remove-orphans"], { cwd: raiz, stdio: "inherit", shell: enWindows });
  spawnSync("docker", ["image", "rm", ...IMAGENES], { cwd: raiz, stdio: "ignore", shell: enWindows });
  rmSync(temporal, { recursive: true, force: true });
}

// Con Ctrl+C también se borra todo.
for (const senal of ["SIGINT", "SIGTERM"]) {
  process.on(senal, () => {
    recoger();
    process.exit(130);
  });
}

async function esperarSalud(segundos) {
  const limite = Date.now() + segundos * 1000;
  while (Date.now() < limite) {
    try {
      const r = await fetch(`${base}/api/salud`);
      if (r.ok) return true;
    } catch {
      // Aún arrancando.
    }
    await new Promise((listo) => setTimeout(listo, 1000));
  }
  return false;
}

let codigo = 1;
try {
  if (!existsSync(join(carpetaE2e, "node_modules")) && ejecutar("e2e: npm ci", "npm", ["ci"], { cwd: carpetaE2e }) !== 0) {
    throw new Error("No se han podido instalar las dependencias de e2e/.");
  }
  // No descarga nada si Chromium ya está (en la CI se instala antes, con sus dependencias del sistema).
  if (ejecutar("e2e: Chromium de Playwright", "npx", ["playwright", "install", "chromium"], { cwd: carpetaE2e }) !== 0) {
    throw new Error("No se ha podido instalar Chromium para Playwright.");
  }
  // Restos de una ejecución anterior que no llegó a borrarse (sus volúmenes tienen otras contraseñas).
  spawnSync("docker", [...compose, "down", "-v", "--remove-orphans"], { cwd: raiz, stdio: "ignore", shell: enWindows });
  if (ejecutar(`Construyendo y levantando el stack (proyecto ${PROYECTO}, puerto ${puerto})`, "docker", [...compose, "up", "-d", "--build", "--wait"]) !== 0) {
    spawnSync("docker", [...compose, "logs", "--tail", "80"], { cwd: raiz, stdio: "inherit", shell: enWindows });
    throw new Error("El stack no ha arrancado: revisa el registro de arriba.");
  }
  if (!(await esperarSalud(60))) throw new Error(`${base}/api/salud no responde.`);
  console.log(`✔ stack listo en ${base}`);
  codigo = ejecutar("Playwright", "npx", ["playwright", "test", ...args], {
    cwd: carpetaE2e,
    env: { ...process.env, E2E_URL: base },
  });
  if (codigo !== 0) {
    console.log("\nRegistro de la API (últimas líneas):");
    spawnSync("docker", [...compose, "logs", "--tail", "60", "api"], { cwd: raiz, stdio: "inherit", shell: enWindows });
    console.log("Informe: npx playwright show-report (en e2e/).");
  }
} catch (error) {
  console.error(`\n✘ ${error instanceof Error ? error.message : error}`);
  codigo = 1;
} finally {
  recoger();
}
console.log(codigo === 0 ? "\nPruebas de extremo a extremo superadas." : "\nLas pruebas de extremo a extremo han fallado.");
process.exit(codigo);
