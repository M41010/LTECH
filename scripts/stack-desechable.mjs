// Stack desechable de Docker Compose para lo que corre contra la aplicación entera en el navegador: las pruebas de
// extremo a extremo (scripts/e2e.mjs) y las capturas de pantalla del README (scripts/capturas.mjs).
// Node sin dependencias; funciona en Windows (PowerShell o Git Bash) y en Linux.
//
// Cada stack va en su propio proyecto de Compose, con sus imágenes renombradas (<proyecto>-web, <proyecto>-api) y sus
// volúmenes: no toca el stack `ltech` (3300) ni sus imágenes. Usa IA_PROVEEDOR=falso (respuestas fijas, sin red), sin
// voz (VOZ_URL vacía) y un archivo de entorno temporal con secretos aleatorios. `recoger()` lo borra todo (`down -v`,
// las dos imágenes y el archivo de entorno); también con Ctrl+C.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const carpetaE2e = join(raiz, "e2e");
export const enWindows = process.platform === "win32";

/** Lanza un comando con la salida en la consola y devuelve su código de salida. */
export function ejecutar(etiqueta, comando, argumentos, opciones = {}) {
  console.log(`\n▶ ${etiqueta}`);
  const r = spawnSync(comando, argumentos, { cwd: raiz, stdio: "inherit", shell: enWindows, ...opciones });
  return r.status ?? 1;
}

/** Dependencias de e2e/ y Chromium de Playwright (no descarga nada si ya están; en la CI se instalan antes). */
export function prepararPlaywright() {
  if (!existsSync(join(carpetaE2e, "node_modules")) && ejecutar("e2e: npm ci", "npm", ["ci"], { cwd: carpetaE2e }) !== 0) {
    throw new Error("No se han podido instalar las dependencias de e2e/.");
  }
  if (ejecutar("e2e: Chromium de Playwright", "npx", ["playwright", "install", "chromium"], { cwd: carpetaE2e }) !== 0) {
    throw new Error("No se ha podido instalar Chromium para Playwright.");
  }
}

/**
 * Prepara (sin levantar nada todavía) un stack desechable en el proyecto `proyecto`, con la web en `puerto`.
 * @param {{ proyecto: string, puerto: string }} opciones
 */
export function crearStackDesechable({ proyecto, puerto }) {
  const imagenes = [`${proyecto}-web`, `${proyecto}-api`];
  const base = `http://127.0.0.1:${puerto}`;

  // Archivo de entorno y archivo que cambia el nombre de las imágenes, en una carpeta temporal propia.
  const temporal = mkdtempSync(join(tmpdir(), `${proyecto}-`));
  const archivoEnv = join(temporal, "stack.env");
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
  writeFileSync(archivoImagenes, `services:\n  web:\n    image: ${imagenes[0]}\n  api:\n    image: ${imagenes[1]}\n`);

  const compose = ["compose", "-p", proyecto, "-f", join(raiz, "compose.yaml"), "-f", archivoImagenes, "--env-file", archivoEnv];
  const docker = (argumentos, opciones = {}) => spawnSync("docker", [...compose, ...argumentos], { cwd: raiz, shell: enWindows, ...opciones });

  let recogido = false;
  function recoger() {
    if (recogido) return;
    recogido = true;
    console.log(`\n▶ Borrando el stack desechable (${proyecto})`);
    docker(["down", "-v", "--remove-orphans"], { stdio: "inherit" });
    spawnSync("docker", ["image", "rm", ...imagenes], { cwd: raiz, stdio: "ignore", shell: enWindows });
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

  /** Construye las imágenes, levanta el stack y espera a que la API responda. Lanza un error si no arranca. */
  async function levantar() {
    // Restos de una ejecución anterior que no llegó a borrarse (sus volúmenes tienen otras contraseñas).
    docker(["down", "-v", "--remove-orphans"], { stdio: "ignore" });
    if (ejecutar(`Construyendo y levantando el stack (proyecto ${proyecto}, puerto ${puerto})`, "docker", [...compose, "up", "-d", "--build", "--wait"]) !== 0) {
      registro(undefined, 80);
      throw new Error("El stack no ha arrancado: revisa el registro de arriba.");
    }
    if (!(await esperarSalud(60))) throw new Error(`${base}/api/salud no responde.`);
    console.log(`✔ stack listo en ${base}`);
  }

  /** Últimas líneas del registro de un servicio (o de todos). */
  function registro(servicio, lineas = 60) {
    docker(["logs", "--tail", String(lineas), ...(servicio ? [servicio] : [])], { stdio: "inherit" });
  }

  /** Ejecuta SQL como superusuario dentro del contenedor de la base de datos (solo para datos de demostración). */
  function sql(texto) {
    const r = docker(["exec", "-T", "db", "psql", "-U", "ltech", "-d", "ltech", "-v", "ON_ERROR_STOP=1", "-q"], {
      input: texto,
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (r.status !== 0) throw new Error("La consulta SQL en la base de datos del stack desechable ha fallado.");
  }

  return { proyecto, puerto, base, levantar, recoger, registro, sql };
}
