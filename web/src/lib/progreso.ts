/**
 * Panel de progreso de un perfil (`GET /api/perfiles/:id/progreso`, `docs/API.md`): tipos del contrato y las
 * constantes que comparten la API y la web. Núcleo (ADR 0002): sin DOM, sin Node y sin red.
 *
 * Los días son días de calendario en la zona horaria del usuario (`zona`, IANA), con formato `AAAA-MM-DD`. Una
 * sesión cuenta en el día en que empezó (`iniciadaEn`), en esa zona.
 */
import type { EstadoTarjeta } from "./fsrs";
import type { NivelMcer, Niveles, Perfil, TipoEvaluacion } from "./tipos";

/** Zona horaria si el cliente no manda otra. */
export const ZONA_POR_DEFECTO = "Europe/Dublin";

/** Días que cubre el mapa de actividad y los repasos por día (hoy incluido). */
export const DIAS_ACTIVIDAD = 90;

/** Categorías de error en el «top». */
export const MAX_CATEGORIAS_PROGRESO = 6;

/** Errores superados recientemente que se enseñan. */
export const MAX_SUPERADOS_RECIENTES = 5;

/** Nota mínima de un repaso que cuenta como acierto («Bien» o «Fácil»). */
export const NOTA_ACIERTO = 3;

/** Una fecha de calendario (`2026-12-02`). */
export type Dia = string;

/**
 * Días seguidos con al menos una sesión analizada. `actual` cuenta hasta hoy o, si hoy todavía no hay sesión,
 * hasta ayer (la racha sigue viva hasta que acaba el día); si el último día con sesión es anterior a ayer, 0.
 */
export interface Racha {
  actual: number;
  maxima: number;
  /** Si hoy ya hay una sesión analizada. */
  hoy: boolean;
  /** Último día con una sesión analizada (`null` si no hay ninguna). */
  ultimoDia: Dia | null;
}

/** Un perfil de `GET /api/perfiles`, con su racha. */
export interface PerfilConRacha extends Perfil {
  racha: Racha;
}

export interface DiaActividad {
  dia: Dia;
  /** Sesiones analizadas que empezaron ese día. */
  sesiones: number;
  /** Suma de su duración, en minutos (redondeada). */
  minutos: number;
}

export interface PuntoNivel {
  /** Cuándo se terminó la evaluación (ISO 8601). */
  fecha: string;
  tipo: TipoEvaluacion;
  niveles: Niveles;
  /** Nivel global de esa evaluación (`nivelGlobal` de `mcer.ts`). */
  global: NivelMcer | null;
}

export interface SemanaErrores {
  /** Lunes de la semana. */
  semana: Dia;
  /** Errores activos al terminar la semana (o ahora, en la semana en curso). */
  activos: number;
  /** Errores superados a esa fecha. */
  superados: number;
}

export interface CategoriaProgreso {
  /** Clave de la categoría (`tiempos-verbales`); su nombre está en el idioma. */
  categoria: string;
  /** Veces que han salido errores de la categoría en el periodo. */
  apariciones: number;
  /** Patrones de error distintos de la categoría que salieron en el periodo. */
  errores: number;
}

export interface ErrorSuperado {
  id: string;
  clavePatron: string;
  categoria: string;
  vecesVisto: number;
  superadoEn: string;
}

export interface DiaRepasos {
  dia: Dia;
  repasos: number;
  /** Repasos con nota ≥ `NOTA_ACIERTO`. */
  aciertos: number;
}

export interface Progreso {
  zona: string;
  /** Hoy en `zona`. */
  hoy: Dia;
  /** Primer día del periodo de las series con `desde` (`null`: todo el historial). */
  desde: Dia | null;
  actividad: {
    racha: Racha;
    /** Sesiones analizadas de siempre. */
    totalSesiones: number;
    totalMinutos: number;
    /** Los últimos `DIAS_ACTIVIDAD` días, del más antiguo a hoy, también los que no tienen sesiones. */
    dias: DiaActividad[];
  };
  /** Evaluaciones del periodo, de la más antigua a la más reciente. */
  niveles: PuntoNivel[];
  errores: {
    /** Ahora mismo (no dependen del periodo). */
    activos: number;
    superados: number;
    /** Una por semana del periodo (desde la creación del perfil si es posterior), de la más antigua a la actual. */
    semanas: SemanaErrores[];
    /** Las más frecuentes del periodo, de más a menos apariciones. */
    categorias: CategoriaProgreso[];
    /** Los últimos que se superaron en el periodo, el más reciente primero. */
    superadosRecientes: ErrorSuperado[];
  };
  vocabulario: {
    /** Tarjetas de ahora (no dependen del periodo). */
    total: number;
    porEstado: Record<EstadoTarjeta, number>;
    /** Repasos del periodo. */
    repasos: number;
    aciertos: number;
    /** `aciertos / repasos`, de 0 a 1 (`null` sin repasos). */
    tasaAcierto: number | null;
    /** Los últimos `DIAS_ACTIVIDAD` días, del más antiguo a hoy. */
    repasosPorDia: DiaRepasos[];
  };
}
