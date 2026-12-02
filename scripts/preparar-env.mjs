#!/usr/bin/env node
// Crea .env a partir de .env.example y rellena los secretos vacíos con valores aleatorios.
// No toca un .env que ya exista (salvo con --forzar, que lo sobrescribe: perderías CLAVE_CIFRADO).
//
//   node scripts/preparar-env.mjs
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, ".env");

if (existsSync(destino) && !process.argv.includes("--forzar")) {
  console.log(".env ya existe: no lo toco. Revisa que tenga CLAVE_CIFRADO y las contraseñas.");
  process.exit(0);
}

const SECRETOS = {
  POSTGRES_PASSWORD: () => randomBytes(24).toString("base64url"),
  POSTGRES_APP_PASSWORD: () => randomBytes(24).toString("base64url"),
  CLAVE_CIFRADO: () => randomBytes(32).toString("base64"),
};

const plantilla = readFileSync(join(raiz, ".env.example"), "utf8");
const salida = plantilla
  .split(/\r?\n/)
  .map((linea) => {
    const [clave, valor] = linea.split("=", 2);
    if (clave in SECRETOS && valor === "") return `${clave}=${SECRETOS[clave]()}`;
    return linea;
  })
  .join("\n");

writeFileSync(destino, salida, { mode: 0o600 });
console.log("Creado .env con secretos aleatorios. Guarda CLAVE_CIFRADO en un sitio seguro.");
console.log("Para usar Claude: IA_PROVEEDOR=anthropic y ANTHROPIC_API_KEY en .env.");
