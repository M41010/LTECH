/**
 * Errores recurrentes del alumno (ADR 0005). Lógica pura: decide qué hacer con los errores guardados de un
 * perfil a partir de los detectados en una sesión analizada; las rutas aplican las operaciones en la base de
 * datos dentro de una transacción.
 *
 * - Detectado y ya guardado → `incrementar` (`veces_visto += apariciones`, `ultima_vez = ahora`, contador de
 *   ausencias a 0). Si estaba `superado` → `reactivar` (lo mismo y vuelve a `activo`).
 * - Detectado y nuevo → `crear` (`activo`).
 * - `activo` y no detectado → `ausente` (`sesiones_sin_aparecer + 1`); al llegar a K sesiones analizadas
 *   seguidas sin aparecer → `superar`.
 * - `superado` y no detectado → nada.
 */
import type { ErrorDetectado, EstadoError } from "@nucleo/tipos";

export type ErrorGuardado = {
  id: string;
  clavePatron: string;
  estado: EstadoError;
  sesionesSinAparecer: number;
};

export type OperacionError =
  /** `detectados`: todas las apariciones de esta sesión; la primera es el ejemplo que se guarda. */
  | { tipo: "crear"; clavePatron: string; detectados: ErrorDetectado[]; ahora: Date }
  | { tipo: "incrementar"; id: string; clavePatron: string; detectados: ErrorDetectado[]; ahora: Date }
  | { tipo: "reactivar"; id: string; clavePatron: string; detectados: ErrorDetectado[]; ahora: Date }
  | { tipo: "ausente"; id: string; clavePatron: string; sesionesSinAparecer: number }
  | { tipo: "superar"; id: string; clavePatron: string; sesionesSinAparecer: number; ahora: Date };

/**
 * Operaciones a aplicar tras analizar una sesión. `detectados` deben tener ya la clave normalizada
 * (`normalizarClavePatron`). `k`: sesiones analizadas seguidas sin aparecer para darlo por superado.
 * Orden estable: primero los guardados (en el orden recibido), luego los nuevos (en el orden detectado).
 */
export function registrarErrores(
  existentes: readonly ErrorGuardado[],
  detectados: readonly ErrorDetectado[],
  k: number,
  ahora: Date,
): OperacionError[] {
  if (!Number.isInteger(k) || k < 1) throw new RangeError("K (sesiones para superar un error) debe ser un entero ≥ 1.");
  const porClave = new Map<string, ErrorDetectado[]>();
  for (const d of detectados) {
    const lista = porClave.get(d.clavePatron);
    if (lista) lista.push(d);
    else porClave.set(d.clavePatron, [d]);
  }

  const operaciones: OperacionError[] = [];
  const guardadas = new Set<string>();
  for (const e of existentes) {
    guardadas.add(e.clavePatron);
    const apariciones = porClave.get(e.clavePatron);
    if (apariciones) {
      operaciones.push({ tipo: e.estado === "superado" ? "reactivar" : "incrementar", id: e.id, clavePatron: e.clavePatron, detectados: apariciones, ahora });
    } else if (e.estado === "activo") {
      const sesionesSinAparecer = e.sesionesSinAparecer + 1;
      operaciones.push(
        sesionesSinAparecer >= k
          ? { tipo: "superar", id: e.id, clavePatron: e.clavePatron, sesionesSinAparecer, ahora }
          : { tipo: "ausente", id: e.id, clavePatron: e.clavePatron, sesionesSinAparecer },
      );
    }
  }
  for (const [clavePatron, apariciones] of porClave) {
    if (!guardadas.has(clavePatron)) operaciones.push({ tipo: "crear", clavePatron, detectados: apariciones, ahora });
  }
  return operaciones;
}

/** Claves de los errores que pasan a `superado` con estas operaciones (`Analisis.erroresSuperados`). */
export function erroresSuperados(operaciones: readonly OperacionError[]): string[] {
  return operaciones.filter((o) => o.tipo === "superar").map((o) => o.clavePatron);
}

const LONGITUD_MAXIMA_CLAVE = 120;

/**
 * Clave estable de un patrón de error: minúsculas, solo `[a-z0-9.-]`, sin tildes, espacios ni guiones bajos
 * (pasan a guiones), sin separadores repetidos ni en los extremos, y con el prefijo del idioma
 * (`en.present-perfect-vs-past-simple`). Si no queda nada, `<idioma>.sin-clasificar`.
 */
export function normalizarClavePatron(clave: string, codigoIdioma: string): string {
  const prefijo = `${codigoIdioma}.`;
  let texto = clave
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/[\s_/]+/g, "-")
    .replace(/[^a-z0-9.-]/g, "")
    .replace(/[.-]{2,}/g, (s) => (s.includes(".") ? "." : "-"))
    .replace(/^[.-]+|[.-]+$/g, "");
  // «en.» se queda en «en» al limpiar los extremos: también es solo el prefijo.
  if (texto === codigoIdioma) texto = "";
  else if (texto.startsWith(prefijo)) texto = texto.slice(prefijo.length).replace(/^[.-]+/, "");
  const resto = texto.slice(0, LONGITUD_MAXIMA_CLAVE - prefijo.length).replace(/[.-]+$/, "") || "sin-clasificar";
  return `${prefijo}${resto}`;
}

/** La categoría si existe para el idioma; si el modelo se ha inventado otra, la general `gramatica`. */
export function resolverCategoria(categoria: string, disponibles: ReadonlySet<string>, porDefecto = "gramatica"): string {
  const limpia = categoria.trim().toLowerCase();
  return disponibles.has(limpia) ? limpia : porDefecto;
}

/**
 * Ajusta los errores detectados por el modelo antes de registrarlos: clave normalizada, categoría conocida y
 * `nuevo` según lo que de verdad está guardado (el modelo puede equivocarse al marcarlo).
 */
export function prepararDetectados(
  detectados: readonly ErrorDetectado[],
  codigoIdioma: string,
  categorias: ReadonlySet<string>,
  clavesGuardadas: ReadonlySet<string>,
): ErrorDetectado[] {
  return detectados.map((d) => {
    const clavePatron = normalizarClavePatron(d.clavePatron, codigoIdioma);
    return { ...d, clavePatron, categoria: resolverCategoria(d.categoria, categorias), nuevo: !clavesGuardadas.has(clavePatron) };
  });
}
