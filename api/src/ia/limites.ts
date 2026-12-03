/**
 * Límites de uso por usuario de lo que cuesta dinero o máquina: las llamadas a la IA (Anthropic u Ollama) y las
 * peticiones al servicio de voz (ADR 0013). Cada recurso lleva su propia cuenta y sus propios mensajes.
 *
 * - **Concurrencia:** como mucho `concurrencia` llamadas a la vez por usuario, contadas en la tabla `limites`
 *   (huecos con concesión renovable, ADR 0019): valen con varias copias de la API y, si una se cae con una llamada
 *   en marcha, el hueco se libera solo en un minuto. Se suma al «un turno a la vez» de cada sesión: sin esto, varias
 *   sesiones o pestañas a la vez multiplicaban el gasto.
 * - **Cuota diaria:** como mucho `llamadasDiarias` llamadas por usuario y día (UTC), contadas en la tabla del recurso
 *   (`uso_ia`, `uso_voz`) para que sobrevivan a un reinicio. Cuenta cada llamada que se intenta, salga bien o mal.
 *
 * `reservar()` comprueba las dos cosas antes de llamar y devuelve la función que libera el hueco de concurrencia (la
 * cuota no se devuelve). Hay que esperarla antes de responder: si no, la petición siguiente del mismo usuario podría
 * encontrar el hueco aún ocupado. Si la base de datos no responde, 503 (falla cerrado).
 */
import type { Pool } from "../db.js";
import { ErrorApi } from "../errores.js";
import { conPlazo, huellaLimite, type Liberar, MS_PLAZO_LIMITES, reservarHueco } from "../limites.js";

export type OpcionesLimitesIA = { llamadasDiarias: number; concurrencia: number };

export const LIMITES_IA_POR_DEFECTO: OpcionesLimitesIA = { llamadasDiarias: 300, concurrencia: 2 };

/** Segundos hasta las 00:00 UTC siguientes, para `Retry-After`. */
export function segundosHastaMananaUtc(ahora: Date): number {
  const manana = Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + 1);
  return Math.max(1, Math.ceil((manana - ahora.getTime()) / 1000));
}

/** Lo que distingue a cada recurso limitado: dónde se cuenta y qué se le dice al usuario. */
export type RecursoLimitado = {
  /** Tabla `(usuario_id, dia, llamadas)`; un nombre fijo de esta lista, nunca de la entrada. */
  tabla: "uso_ia" | "uso_voz";
  /** Espacio de sus huecos de concurrencia en `limites`. */
  espacio: "ia" | "voz";
  /** Para el 503 si la base de datos no responde. */
  que: string;
  errorOcupado: () => ErrorApi;
  errorCuota: (maximo: number, retryAfter: string) => ErrorApi;
};

export const RECURSO_IA: RecursoLimitado = {
  tabla: "uso_ia",
  espacio: "ia",
  que: "el límite de uso del tutor",
  errorOcupado: () =>
    new ErrorApi(
      429,
      "ia_ocupada",
      "El tutor ya está trabajando en otra respuesta tuya (quizá en otra pestaña). Espera a que termine y vuelve a intentarlo.",
      undefined,
      { "Retry-After": "5" },
    ),
  errorCuota: (maximo, retryAfter) =>
    new ErrorApi(
      429,
      "cuota_ia_agotada",
      `Has llegado al máximo de ${maximo} respuestas del tutor por hoy. Vuelve mañana (el ` +
        "contador se reinicia a las 00:00 UTC) o, si es tu instancia, sube IA_LLAMADAS_DIARIAS en .env.",
      undefined,
      { "Retry-After": retryAfter },
    ),
};

export const RECURSO_VOZ: RecursoLimitado = {
  tabla: "uso_voz",
  espacio: "voz",
  que: "el límite de uso de la voz",
  errorOcupado: () =>
    new ErrorApi(
      429,
      "voz_ocupada",
      "Ya hay un audio tuyo en marcha (transcribiéndose o leyéndose). Espera a que termine y vuelve a intentarlo.",
      undefined,
      { "Retry-After": "3" },
    ),
  errorCuota: (maximo, retryAfter) =>
    new ErrorApi(
      429,
      "cuota_voz_agotada",
      `Has llegado al máximo de ${maximo} usos de la voz por hoy (dictados y lecturas en voz alta). Puedes seguir ` +
        "escribiendo; la voz vuelve a las 00:00 UTC o, si es tu instancia, sube VOZ_PETICIONES_DIARIAS en .env.",
      undefined,
      { "Retry-After": retryAfter },
    ),
};

export class LimitesIA {
  constructor(
    private pool: Pick<Pool, "query" | "connect">,
    private opciones: OpcionesLimitesIA = LIMITES_IA_POR_DEFECTO,
    private ahora: () => Date = () => new Date(),
    private recurso: RecursoLimitado = RECURSO_IA,
    private msPlazo: number = MS_PLAZO_LIMITES,
  ) {}

  /** Reserva una llamada para el usuario o lanza 429. Espera a lo que devuelve al terminar, antes de responder. */
  async reservar(usuarioId: string): Promise<Liberar> {
    const { espacio, que } = this.recurso;
    // El hueco se ocupa ya: mientras se consulta la cuota, otra petición no puede colarse.
    const liberar = await reservarHueco(this.pool, {
      grupo: `${espacio}:${huellaLimite(espacio, usuarioId)}`,
      maximo: this.opciones.concurrencia,
      usuarioId,
      ahora: this.ahora,
      msPlazo: this.msPlazo,
      que,
    });
    if (!liberar) throw this.recurso.errorOcupado();
    try {
      await conPlazo(this.msPlazo, que, () => this.consumirCuota(usuarioId));
    } catch (error) {
      await liberar();
      throw error;
    }
    return liberar;
  }

  /** Suma una llamada al día de hoy (UTC), solo si no se ha llegado al máximo; si no, el 429 de la cuota del recurso. */
  private async consumirCuota(usuarioId: string): Promise<void> {
    const ahora = this.ahora();
    const dia = ahora.toISOString().slice(0, 10);
    // El nombre de la tabla viene de RECURSO_IA o RECURSO_VOZ (constantes), nunca de la petición.
    const { rows } = await this.pool.query(
      `INSERT INTO ${this.recurso.tabla} AS u (usuario_id, dia, llamadas) VALUES ($1, $2, 1)
       ON CONFLICT (usuario_id, dia) DO UPDATE SET llamadas = u.llamadas + 1 WHERE u.llamadas < $3
       RETURNING llamadas`,
      [usuarioId, dia, this.opciones.llamadasDiarias],
    );
    if (rows.length === 0) throw this.recurso.errorCuota(this.opciones.llamadasDiarias, String(segundosHastaMananaUtc(ahora)));
  }
}
