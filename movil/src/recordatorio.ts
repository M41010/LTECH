/**
 * Recordatorio diario con `expo-notifications`: notificaciones **locales** (programadas en el teléfono, sin servidor de
 * notificaciones ni token de push). La lógica (texto, hora, permiso) está en `logica/recordatorio.ts`; aquí solo se
 * guarda, se pide permiso y se programa. En la versión web no hay recordatorio.
 */
import * as Notifications from "expo-notifications";
import { AndroidImportance, IosAuthorizationStatus } from "expo-notifications";
import { Platform } from "react-native";
import { CLAVES, guardar, leer } from "./almacen";
import {
  type AjustesRecordatorio,
  contenidoRecordatorio,
  type EstadoPermiso,
  estadoPermiso,
  leerAjustesRecordatorio,
  planRecordatorio,
  type PlanRecordatorio,
} from "./logica/recordatorio";

export const RECORDATORIO_DISPONIBLE = Platform.OS !== "web";
/** Canal de Android (obligatorio desde Android 8, y sin él no sale el permiso en Android 13+). */
const CANAL = "recordatorio-diario";
/** Para reconocer (y cancelar) solo nuestra notificación. */
const IDENTIFICADOR = "ltech-recordatorio-diario";

if (RECORDATORIO_DISPONIBLE) {
  // Con la app abierta, la notificación también se enseña (en la lista y como aviso), sin sonido.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

async function prepararCanal(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CANAL, {
    name: "Recordatorio diario",
    description: "Un aviso al día a la hora que elijas para tu sesión de idiomas.",
    importance: AndroidImportance.DEFAULT,
  });
}

function traducirPermiso(permiso: Notifications.NotificationPermissionsStatus): EstadoPermiso {
  const ios = permiso.ios?.status;
  return estadoPermiso({
    granted: permiso.granted,
    canAskAgain: permiso.canAskAgain,
    iosEstado:
      ios === IosAuthorizationStatus.AUTHORIZED
        ? "autorizado"
        : ios === IosAuthorizationStatus.PROVISIONAL
          ? "provisional"
          : "otro",
  });
}

export async function leerPermiso(): Promise<EstadoPermiso> {
  if (!RECORDATORIO_DISPONIBLE) return "denegado";
  return traducirPermiso(await Notifications.getPermissionsAsync());
}

/** Pide el permiso (la pantalla ya ha explicado para qué). */
export async function pedirPermiso(): Promise<EstadoPermiso> {
  if (!RECORDATORIO_DISPONIBLE) return "denegado";
  await prepararCanal();
  return traducirPermiso(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } }));
}

export async function leerAjustes(): Promise<AjustesRecordatorio> {
  return leerAjustesRecordatorio(await leer(CLAVES.recordatorio));
}

export async function guardarAjustes(ajustes: AjustesRecordatorio): Promise<void> {
  await guardar(CLAVES.recordatorio, JSON.stringify(ajustes));
}

/** Sustituye la notificación programada por la del plan (o la quita, con `null`). */
async function programar(plan: PlanRecordatorio | null): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(IDENTIFICADOR).catch(() => undefined);
  if (!plan) return;
  await prepararCanal();
  await Notifications.scheduleNotificationAsync({
    identifier: IDENTIFICADOR,
    content: { title: plan.titulo, body: plan.cuerpo, sound: false },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: plan.hora, minute: plan.minuto, channelId: CANAL },
  });
}

type TareaGuardada = { tarea: string; fecha: string };

async function leerTarea(): Promise<{ tarea: string; fecha: Date } | null> {
  try {
    const guardada = JSON.parse((await leer(CLAVES.tarea)) ?? "null") as TareaGuardada | null;
    return guardada && typeof guardada.tarea === "string" ? { tarea: guardada.tarea, fecha: new Date(guardada.fecha) } : null;
  } catch {
    return null;
  }
}

/**
 * Vuelve a programar el recordatorio con los ajustes guardados y la tarea más reciente. `tarea`: la nueva (al terminar
 * una sesión o al cargar el inicio); `null` la olvida (al salir); sin indicar, se usa la guardada. Si está desactivado
 * o falta el permiso, se quita. Nunca lanza: un fallo aquí no debe romper la pantalla que lo pide.
 */
export async function actualizarRecordatorio(tarea?: { tarea: string; fecha: Date } | null): Promise<void> {
  if (!RECORDATORIO_DISPONIBLE) return;
  try {
    if (tarea !== undefined) {
      await guardar(CLAVES.tarea, tarea ? JSON.stringify({ tarea: tarea.tarea, fecha: tarea.fecha.toISOString() } satisfies TareaGuardada) : null);
    }
    const ajustes = await leerAjustes();
    const permitido = ajustes.activo && (await leerPermiso()) === "concedido";
    const contenido = contenidoRecordatorio(tarea === undefined ? await leerTarea() : tarea, new Date());
    await programar(permitido ? planRecordatorio(ajustes, contenido) : null);
  } catch {
    // Sin recordatorio esta vez: se reprograma la próxima vez que se abra el inicio.
  }
}
