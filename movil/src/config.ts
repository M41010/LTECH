/**
 * Configuración de la app. La dirección del servidor (la web de LTECH, que reenvía `/api/*`) sale de
 * `EXPO_PUBLIC_API_URL` y se puede cambiar dentro de la app (pantalla «Servidor»), que la guarda en el teléfono.
 */
import { fetch as fetchExpo } from "expo/fetch";
import type { FetchApi } from "./logica/api";
import { normalizarUrlApi } from "./logica/url";

/** En desarrollo se admite `http://` (la IP del PC en la red local); en una build para publicar, solo `https://`. */
export const DESARROLLO = typeof __DEV__ !== "undefined" && __DEV__;

const variable = normalizarUrlApi(process.env.EXPO_PUBLIC_API_URL ?? "", { desarrollo: DESARROLLO });
/** La de `EXPO_PUBLIC_API_URL` si es válida; si no, nada (la app pide que se escriba). */
export const SERVIDOR_POR_DEFECTO: string | null = variable.ok ? variable.url : null;

/**
 * `fetch` de `expo/fetch`: en Android e iOS lee el cuerpo en streaming (el tutor aparece mientras escribe). Nunca
 * manda cookies (`credentials: "omit"`): la sesión de la app va solo en `Authorization`, y una cookie de la web en
 * el mismo anfitrión haría la petición ambigua (ADR 0014).
 */
export const fetchApi: FetchApi = (url, { method, headers, body, signal }) =>
  fetchExpo(url, { method, headers, body, signal, credentials: "omit" });
