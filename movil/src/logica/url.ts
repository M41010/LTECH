/**
 * La dirección del servidor de LTECH que escribe la persona (o la de `EXPO_PUBLIC_API_URL`): la de la web, que
 * reenvía `/api/*` a la API. Se normaliza y se valida sin `URL` (por no depender del polyfill del entorno).
 */

export type ResultadoUrl = { ok: true; url: string } | { ok: false; mensaje: string };

const FORMA = /^(https?):\/\/([^/?#\s@]+)(\/[^?#\s]*)?$/i;
const ANFITRION = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i;

/**
 * - Sin esquema se añade `http://` en desarrollo y `https://` en una build para publicar.
 * - Se quitan las barras finales y un `/api` final (la app ya lo añade).
 * - Fuera de desarrollo, solo `https://`: con `http://` el token y lo que escribes irían sin cifrar.
 * - Nada de usuario y contraseña en la dirección (`@`), ni consultas ni fragmentos.
 */
export function normalizarUrlApi(texto: string, { desarrollo }: { desarrollo: boolean }): ResultadoUrl {
  let limpia = texto.trim();
  if (limpia === "") return { ok: false, mensaje: "Escribe la dirección del servidor, como http://192.168.1.20:3300." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(limpia)) limpia = `${desarrollo ? "http" : "https"}://${limpia}`;
  const partes = FORMA.exec(limpia);
  const anfitrion = partes?.[2] ?? "";
  if (!partes || !ANFITRION.test(anfitrion)) {
    return { ok: false, mensaje: "Esa dirección no es válida. Escribe algo como http://192.168.1.20:3300 (sin espacios)." };
  }
  const puerto = Number(/:(\d+)$/.exec(anfitrion)?.[1] ?? "1");
  if (puerto < 1 || puerto > 65535) return { ok: false, mensaje: "El puerto de la dirección no es válido (1–65535)." };
  const esquema = (partes[1] ?? "").toLowerCase();
  if (esquema !== "https" && !desarrollo) {
    return { ok: false, mensaje: "Esta versión de la app solo se conecta por https://, para que tu sesión viaje cifrada." };
  }
  const ruta = (partes[3] ?? "").replace(/\/+$/, "").replace(/\/api$/i, "").replace(/\/+$/, "");
  return { ok: true, url: `${esquema}://${anfitrion.toLowerCase()}${ruta}` };
}
