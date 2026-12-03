/**
 * Qué archivos temporales con datos personales deja la app en el teléfono y cuáles hay que barrer (ADR 0018). Lo
 * nativo (`expo-file-system`) está en `voz.ts` y `exportar.ts`; aquí, solo los nombres, para poder probarlos.
 *
 * El grabador de `expo-audio` (SDK 58) no deja elegir la carpeta, solo `cache` o `document` y el nombre del archivo:
 * escribe en `<caché>/Audio/` en Android y en `<caché>/ExpoAudio/` en iOS. Por eso cada grabación lleva un prefijo
 * propio y, al barrer, se borran solo las grabaciones de la app en esa carpeta (no se vacía entera).
 */

/** Prefijo de los archivos que graba la app. */
export const PREFIJO_GRABACION = "ltech-voz-";

/** Nombre que pone `expo-audio` si no se le da uno (`recording-<UUID>`): así se grababa antes de este cambio. */
export const PREFIJO_GRABACION_EXPO = "recording-";

/** Las grabaciones son M4A (AAC en MPEG-4). */
export const EXTENSION_GRABACION = ".m4a";

/** La subcarpeta de la caché en la que escribe el grabador de `expo-audio`, o `null` si en ese sistema no hay voz. */
export function carpetaDelGrabador(sistema: string): string | null {
  if (sistema === "android") return "Audio";
  if (sistema === "ios") return "ExpoAudio";
  return null;
}

/**
 * Nombre (sin extensión, que la añade `expo-audio`) de una grabación nueva. Solo letras, cifras y guiones: el grabador
 * rechaza separadores de ruta y `..`.
 */
export function nombreGrabacion(ahora: number, contador: number): string {
  return `${PREFIJO_GRABACION}${Math.max(0, Math.trunc(ahora))}-${Math.max(0, Math.trunc(contador))}`;
}

/** Si un archivo de la carpeta del grabador es una grabación de la app (de esta versión o de antes) y hay que borrarlo. */
export function esGrabacionPropia(nombre: string): boolean {
  if (!nombre.toLowerCase().endsWith(EXTENSION_GRABACION)) return false;
  return nombre.startsWith(PREFIJO_GRABACION) || nombre.startsWith(PREFIJO_GRABACION_EXPO);
}
