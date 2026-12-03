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
// `down -v`, borra las dos imágenes y el archivo de entorno (scripts/stack-desechable.mjs). Sale con el código de
// Playwright.
import { carpetaE2e, crearStackDesechable, ejecutar, prepararPlaywright } from "./stack-desechable.mjs";

const args = process.argv.slice(2);

if (args.includes("--ayuda") || args.includes("-h")) {
  console.log(
    "Uso: node scripts/e2e.mjs [argumentos de playwright test]\n" +
      "Levanta un stack desechable (proyecto ltech-e2e) en el puerto 3303 (o E2E_PUERTO), corre las pruebas de e2e/ y lo borra.",
  );
  process.exit(0);
}

const stack = crearStackDesechable({ proyecto: "ltech-e2e", puerto: process.env.E2E_PUERTO ?? "3303" });

let codigo = 1;
try {
  prepararPlaywright();
  await stack.levantar();
  codigo = ejecutar("Playwright", "npx", ["playwright", "test", ...args], {
    cwd: carpetaE2e,
    env: { ...process.env, E2E_URL: stack.base },
  });
  if (codigo !== 0) {
    console.log("\nRegistro de la API (últimas líneas):");
    stack.registro("api", 60);
    console.log("Informe: npx playwright show-report (en e2e/).");
  }
} catch (error) {
  console.error(`\n✘ ${error instanceof Error ? error.message : error}`);
  codigo = 1;
} finally {
  stack.recoger();
}
console.log(codigo === 0 ? "\nPruebas de extremo a extremo superadas." : "\nLas pruebas de extremo a extremo han fallado.");
process.exit(codigo);
