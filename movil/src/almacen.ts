/**
 * Lo que la app guarda en el teléfono: la sesión (token), la dirección del servidor, los ajustes del recordatorio, la
 * última tarea y la preferencia de leer en voz alta. Todo en el almacén cifrado del sistema (`expo-secure-store`:
 * Keychain en iOS, Keystore en Android), legible solo con el teléfono desbloqueado y sin pasar a otro en una copia de
 * seguridad (en uno nuevo se vuelve a entrar). En la versión web (solo para desarrollar), en `localStorage`.
 */
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const web = Platform.OS === "web";
const OPCIONES: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Las claves, con versión para poder cambiar el formato sin leer basura. */
export const CLAVES = {
  sesion: "ltech.sesion.v1",
  servidor: "ltech.servidor.v1",
  recordatorio: "ltech.recordatorio.v1",
  tarea: "ltech.tarea.v1",
  /** «Leer respuestas en voz alta» (`1` o `0`): de este teléfono, no de la cuenta. */
  lectura: "ltech.leerEnVozAlta.v1",
} as const;

export async function leer(clave: string): Promise<string | null> {
  if (web) {
    try {
      return globalThis.localStorage?.getItem(clave) ?? null;
    } catch {
      return null;
    }
  }
  try {
    return await SecureStore.getItemAsync(clave, OPCIONES);
  } catch {
    // Un valor que el sistema ya no puede descifrar (p. ej. tras restaurar el teléfono): como si no hubiera.
    return null;
  }
}

export async function guardar(clave: string, valor: string | null): Promise<void> {
  if (web) {
    try {
      if (valor === null) globalThis.localStorage?.removeItem(clave);
      else globalThis.localStorage?.setItem(clave, valor);
    } catch {
      // Sin almacenamiento, dura lo que la pestaña.
    }
    return;
  }
  if (valor === null) await SecureStore.deleteItemAsync(clave, OPCIONES);
  else await SecureStore.setItemAsync(clave, valor, OPCIONES);
}
