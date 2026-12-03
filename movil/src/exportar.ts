/**
 * Guardar y compartir la exportación de los datos (`GET /api/cuenta/exportacion`). En el teléfono se escribe en una
 * carpeta propia de la caché de la app (`expo-file-system`) y se abre la hoja de compartir del sistema
 * (`expo-sharing`), desde la que se guarda en Archivos, en Drive o donde se quiera. En la versión web, se descarga.
 *
 * El archivo lleva todo lo que la persona ha escrito, en claro: la copia de la caché se borra (`borrarExportaciones`)
 * al arrancar la app, al entrar en «Tu cuenta» y al salir de ella, en la siguiente exportación y al cerrar la sesión.
 *
 * No se borra en cuanto se resuelve `shareAsync`: en Android, la promesa se resuelve al elegir destino (o incluso
 * antes), mientras la otra app (Drive, Archivos…) puede seguir leyendo el archivo; borrarlo ahí rompería la copia. Por
 * eso se espera a que la persona salga de la pantalla, que ya ha vuelto de compartir.
 */
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { Exportacion } from "./logica/cuenta";

const web = Platform.OS === "web";
const carpeta = () => new Directory(Paths.cache, "exportacion");

/** Borra las copias de exportaciones anteriores que queden en la caché del teléfono. */
export function borrarExportaciones(): void {
  if (web) return;
  try {
    const dir = carpeta();
    if (dir.exists) dir.delete();
  } catch {
    // Si no se puede borrar ahora, la caché la limpia el sistema cuando le hace falta.
  }
}

function descargarEnWeb({ nombre, contenido }: Exportacion): void {
  const url = URL.createObjectURL(new Blob([contenido], { type: "application/json" }));
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Guarda la exportación y abre la hoja de compartir. Lanza un `Error` con un mensaje en español si no puede. */
export async function guardarYCompartir(exportacion: Exportacion): Promise<void> {
  if (web) {
    descargarEnWeb(exportacion);
    return;
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Este teléfono no deja compartir archivos desde la app. Descarga tus datos desde la web de LTECH.");
  }
  let archivo: File;
  try {
    borrarExportaciones();
    const dir = carpeta();
    dir.create({ intermediates: true, idempotent: true });
    archivo = new File(dir, exportacion.nombre);
    archivo.create({ overwrite: true });
    await archivo.write(exportacion.contenido);
  } catch {
    throw new Error("No se ha podido guardar el archivo en el teléfono. Comprueba que queda espacio libre e inténtalo otra vez.");
  }
  // Sin borrar al terminar: ver arriba (en Android, la app de destino puede seguir leyéndolo).
  await Sharing.shareAsync(archivo.uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: "Guardar tus datos de LTECH" });
}
