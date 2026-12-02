/**
 * Migración de los datos cifrados al formato actual (ADR 0003), en el arranque y tras las migraciones SQL.
 *
 * Recorre `COLUMNAS_CIFRADAS` y reescribe en `v2` (AES-GCM con AAD `tabla:columna:id`) todo valor que no lo esté:
 *
 * - `v1:` (sin AAD): se descifra y se vuelve a cifrar. Si no se puede descifrar, el arranque falla: casi seguro
 *   que `CLAVE_CIFRADO` no es la que cifró los datos, y mejor no arrancar que mezclar claves.
 * - En claro (solo en las columnas que antes no se cifraban, `antesEnClaro`): se cifra tal cual.
 *
 * Es idempotente: solo toca lo que no empieza por `v2:`, así que en un arranque normal no hace nada. Trabaja por
 * lotes, cada uno en su transacción, con un bloqueo consultivo para que dos copias de la API no lo hagan a la vez.
 */
import { type Cifrador, cifradorIniciado, type ColumnaCifrada, COLUMNAS_CIFRADAS, esCifradoV1 } from "./cifrado.js";
import { enTransaccion, type Pool } from "./db.js";

const BLOQUEO_RECIFRADO = 0x17ec4003;
const TAMANO_LOTE = 200;

/** El valor en claro de lo guardado, sea `v1` o texto sin cifrar. */
function enClaro(columna: ColumnaCifrada, cifrador: Cifrador, id: string, valor: string): string {
  const ubicacion = { tabla: columna.tabla, columna: columna.columna, id };
  if (esCifradoV1(valor)) {
    try {
      return cifrador.descifrar(valor, ubicacion);
    } catch (error) {
      // En una columna que antes iba en claro, un texto que empieza por «v1:» puede ser solo eso, texto.
      if (columna.antesEnClaro) return valor;
      throw new Error(
        `No se puede descifrar ${columna.tabla}.${columna.columna} (fila ${id}) para pasarlo a v2: ` +
          "¿CLAVE_CIFRADO es la misma con la que se guardaron los datos? La API no arranca para no mezclar claves.",
        { cause: error },
      );
    }
  }
  if (columna.antesEnClaro) return valor;
  throw new Error(`${columna.tabla}.${columna.columna} (fila ${id}) tiene un valor sin cifrar o con un formato desconocido.`);
}

/** Pasa a `v2` lo que quede en `v1` o en claro. Devuelve cuántos valores ha reescrito en cada columna. */
export async function migrarCifrado(pool: Pool, columnas: readonly ColumnaCifrada[] = COLUMNAS_CIFRADAS): Promise<Record<string, number>> {
  const cifrador = cifradorIniciado();
  const reescritos: Record<string, number> = {};
  for (const columna of columnas) {
    // Los nombres vienen de la lista fija de cifrado.ts (validados allí), nunca de la entrada del usuario.
    const { tabla, columna: col, columnaId } = columna;
    let total = 0;
    for (;;) {
      const hechos = await enTransaccion(pool, async (cliente) => {
        await cliente.query("SELECT pg_advisory_xact_lock($1)", [BLOQUEO_RECIFRADO]);
        const { rows } = await cliente.query<{ id: string; valor: string }>(
          `SELECT ${columnaId}::text AS id, ${col} AS valor FROM ${tabla}
           WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'v2:%'
           ORDER BY ${columnaId} LIMIT $1 FOR UPDATE`,
          [TAMANO_LOTE],
        );
        for (const { id, valor } of rows) {
          const nuevo = cifrador.cifrar(enClaro(columna, cifrador, id, valor), { tabla, columna: col, id });
          await cliente.query(`UPDATE ${tabla} SET ${col} = $2 WHERE ${columnaId} = $1`, [id, nuevo]);
        }
        return rows.length;
      });
      total += hechos;
      if (hechos < TAMANO_LOTE) break;
    }
    if (total) reescritos[`${tabla}.${col}`] = total;
  }
  return reescritos;
}
