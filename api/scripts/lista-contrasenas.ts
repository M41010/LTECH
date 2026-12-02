/**
 * Rehace datos/contrasenas-filtradas.txt.gz a partir de una lista de SecLists (ver datos/LEEME.md):
 *   npx tsx scripts/lista-contrasenas.ts <Pwdb_top-1000000.txt>
 * Se queda con las de 12 caracteres o más (las cortas ya se rechazan por longitud), normalizadas igual que al
 * comprobar, sin repetir y ordenadas, para que el archivo comprimido ocupe poco.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { LONGITUD_MINIMA_CONTRASENA, normalizar } from "../src/contrasenas.js";

const origen = process.argv[2];
if (!origen) {
  console.error("Uso: npx tsx scripts/lista-contrasenas.ts <lista.txt>");
  process.exit(1);
}

const lineas = readFileSync(origen, "utf8").split(/\r?\n/);
const largas = new Set(lineas.filter((l) => l.length >= LONGITUD_MINIMA_CONTRASENA).map(normalizar).filter(Boolean));
const texto = [...largas].sort().join("\n") + "\n";
const destino = new URL("../datos/contrasenas-filtradas.txt.gz", import.meta.url);
writeFileSync(destino, gzipSync(texto, { level: 9 }));
console.log(`${lineas.length} líneas leídas, ${largas.size} contraseñas guardadas en ${destino.pathname}`);
