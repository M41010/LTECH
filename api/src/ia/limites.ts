/**
 * Límites de uso de la IA por usuario: cada llamada cuesta dinero (Anthropic) o máquina (Ollama).
 *
 * - **Concurrencia:** como mucho `concurrencia` llamadas a la vez por usuario (en memoria, una sola copia de la
 *   API). Se suma al «un turno a la vez» de cada sesión: sin esto, varias sesiones o pestañas a la vez
 *   multiplicaban el gasto.
 * - **Cuota diaria:** como mucho `llamadasDiarias` llamadas por usuario y día (UTC), contadas en la tabla `uso_ia`
 *   para que sobrevivan a un reinicio. Cuenta cada llamada que se intenta, salga bien o mal.
 *
 * `reservar()` comprueba las dos cosas antes de llamar a la IA y devuelve la función que libera el hueco de
 * concurrencia (la cuota no se devuelve).
 */
import type { Pool } from "../db.js";
import { ErrorApi } from "../errores.js";

export type OpcionesLimitesIA = { llamadasDiarias: number; concurrencia: number };

export const LIMITES_IA_POR_DEFECTO: OpcionesLimitesIA = { llamadasDiarias: 300, concurrencia: 2 };

/** Segundos hasta las 00:00 UTC siguientes, para `Retry-After`. */
export function segundosHastaMananaUtc(ahora: Date): number {
  const manana = Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + 1);
  return Math.max(1, Math.ceil((manana - ahora.getTime()) / 1000));
}

export class LimitesIA {
  private enCurso = new Map<string, number>();

  constructor(
    private pool: Pick<Pool, "query">,
    private opciones: OpcionesLimitesIA = LIMITES_IA_POR_DEFECTO,
    private ahora: () => Date = () => new Date(),
  ) {}

  /** Reserva una llamada a la IA para el usuario o lanza 429. Llama a lo que devuelve al terminar. */
  async reservar(usuarioId: string): Promise<() => void> {
    const actuales = this.enCurso.get(usuarioId) ?? 0;
    if (actuales >= this.opciones.concurrencia) {
      throw new ErrorApi(
        429,
        "ia_ocupada",
        "El tutor ya está trabajando en otra respuesta tuya (quizá en otra pestaña). Espera a que termine y vuelve a intentarlo.",
        undefined,
        { "Retry-After": "5" },
      );
    }
    // El hueco se ocupa ya: mientras se consulta la cuota, otra petición no puede colarse.
    this.enCurso.set(usuarioId, actuales + 1);
    let liberado = false;
    const liberar = () => {
      if (liberado) return;
      liberado = true;
      const quedan = (this.enCurso.get(usuarioId) ?? 1) - 1;
      if (quedan > 0) this.enCurso.set(usuarioId, quedan);
      else this.enCurso.delete(usuarioId);
    };
    try {
      await this.consumirCuota(usuarioId);
    } catch (error) {
      liberar();
      throw error;
    }
    return liberar;
  }

  /** Suma una llamada al día de hoy (UTC), solo si no se ha llegado al máximo; si no, 429 `cuota_ia_agotada`. */
  private async consumirCuota(usuarioId: string): Promise<void> {
    const ahora = this.ahora();
    const dia = ahora.toISOString().slice(0, 10);
    const { rows } = await this.pool.query(
      `INSERT INTO uso_ia AS u (usuario_id, dia, llamadas) VALUES ($1, $2, 1)
       ON CONFLICT (usuario_id, dia) DO UPDATE SET llamadas = u.llamadas + 1 WHERE u.llamadas < $3
       RETURNING llamadas`,
      [usuarioId, dia, this.opciones.llamadasDiarias],
    );
    if (rows.length === 0) {
      throw new ErrorApi(
        429,
        "cuota_ia_agotada",
        `Has llegado al máximo de ${this.opciones.llamadasDiarias} respuestas del tutor por hoy. Vuelve mañana (el ` +
          "contador se reinicia a las 00:00 UTC) o, si es tu instancia, sube IA_LLAMADAS_DIARIAS en .env.",
        undefined,
        { "Retry-After": String(segundosHastaMananaUtc(ahora)) },
      );
    }
  }
}
