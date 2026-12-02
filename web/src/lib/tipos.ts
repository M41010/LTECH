/**
 * Tipos del contrato entre la API y la web (`docs/API.md`). Núcleo compartido (ADR 0002): la web lo
 * importa como `@/lib/tipos` y la API como `@nucleo/tipos`. Si cambia el contrato, cambian los dos.
 *
 * Cada enumerado tiene además una constante con sus valores (`NIVELES_MCER`, `DESTREZAS`…) para validar
 * en otros sitios (zod en la API, formularios en la web) sin repetir la lista. Los tipos se derivan de
 * esas constantes, así que no pueden desincronizarse.
 */

import type { EstadoTarjeta } from "./fsrs";

// ---- Enumerados ----

/** Niveles del Marco Común Europeo de Referencia, de menor a mayor. */
export const NIVELES_MCER = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type NivelMcer = (typeof NIVELES_MCER)[number];

/** Destrezas que se evalúan por separado. Las orales quedan sin evaluar hasta la fase 2 (voz). */
export const DESTREZAS = [
  "comprension_oral",
  "expresion_oral",
  "lectura",
  "escritura",
  "gramatica",
  "vocabulario",
] as const;
export type Destreza = (typeof DESTREZAS)[number];

/** Nivel por destreza; `null` = sin evaluar. */
export type Niveles = Record<Destreza, NivelMcer | null>;

export const MODOS = ["perfeccionamiento", "desde_cero"] as const;
export type Modo = (typeof MODOS)[number];

export const TIPOS_SESION = ["conversacion", "evaluacion", "leccion"] as const;
export type TipoSesion = (typeof TIPOS_SESION)[number];

export const ESTADOS_SESION = ["en_curso", "finalizada", "analizada", "fallida"] as const;
export type EstadoSesion = (typeof ESTADOS_SESION)[number];

export const ESTADOS_ERROR = ["activo", "superado"] as const;
export type EstadoError = (typeof ESTADOS_ERROR)[number];

export const ROLES_MENSAJE = ["usuario", "tutor"] as const;
export type RolMensaje = (typeof ROLES_MENSAJE)[number];

/** Cómo llegó un mensaje del alumno: escrito o dictado por voz (transcrito y revisado por él antes de enviarlo). */
export const ORIGENES_MENSAJE = ["texto", "voz"] as const;
export type OrigenMensaje = (typeof ORIGENES_MENSAJE)[number];

export const GRAVEDADES_ERROR = ["menor", "repetido", "cambia_sentido"] as const;
export type GravedadError = (typeof GRAVEDADES_ERROR)[number];

export const TIPOS_EVALUACION = ["inicial", "reevaluacion"] as const;
export type TipoEvaluacion = (typeof TIPOS_EVALUACION)[number];

/** Rol de una cuenta (ADR 0016): `admin` invita y ve la lista de cuentas (nunca su contenido); `alumno`, solo lo suyo. */
export const ROLES = ["admin", "alumno"] as const;
export type Rol = (typeof ROLES)[number];

/** Estado de una invitación: se puede usar, ya se usó, se anuló o pasó su fecha. */
export const ESTADOS_INVITACION = ["pendiente", "usada", "revocada", "caducada"] as const;
export type EstadoInvitacion = (typeof ESTADOS_INVITACION)[number];

/**
 * Cómo ha cambiado el nivel de una destreza entre dos evaluaciones. `no_evaluada`: tenía nivel, pero esta vez no se
 * midió (una oral sin voz; el perfil conserva el de antes). `sin_datos`: no tenía nivel antes.
 */
export const CAMBIOS_NIVEL = ["sube", "igual", "baja", "no_evaluada", "sin_datos"] as const;
export type CambioNivel = (typeof CAMBIOS_NIVEL)[number];

/** Estado de una unidad del currículo en un perfil. Sin progreso guardado, `pendiente`. */
export const ESTADOS_UNIDAD = ["pendiente", "en_curso", "completada"] as const;
export type EstadoUnidad = (typeof ESTADOS_UNIDAD)[number];

// ---- Entidades ----

export interface Usuario {
  id: string;
  correo: string;
  nombre: string;
  rol: Rol;
  creadoEn: string;
}

/** Una cuenta en la lista del admin: quién es, desde cuándo y cuándo usó LTECH por última vez. Nada de su contenido. */
export interface CuentaAdmin extends Usuario {
  /** null si no ha entrado nunca desde que se apunta (cuentas anteriores a la fase 4 sin sesiones). */
  ultimoUso: string | null;
}

/** Una invitación para crear cuenta. El token no está: solo se ve al crearla. */
export interface Invitacion {
  id: string;
  /** Si va atada a un correo, solo vale para ese. */
  correo: string | null;
  estado: EstadoInvitacion;
  creadaEn: string;
  caducaEn: string;
  usadaEn: string | null;
  /** La cuenta que se creó con ella (si sigue existiendo). */
  usadaPor: { id: string; nombre: string } | null;
}

export interface CategoriaError {
  clave: string;
  nombre: string;
  descripcion: string;
}

export interface Idioma {
  codigo: string;
  nombre: string;
  nombreNativo: string;
  modoPorDefecto: Modo;
  categoriasError: CategoriaError[];
}

export interface Perfil {
  id: string;
  idioma: string;
  modo: Modo;
  niveles: Niveles;
  nivelGlobal: NivelMcer | null;
  fechaUltimaEvaluacion: string | null;
  evaluacionPendiente: boolean;
  /**
   * Toca la reevaluación periódica: han pasado `REEVALUACION_DIAS` desde la última evaluación y no está pospuesta
   * (`reevaluacion.ts`). Siempre `false` mientras falte la inicial.
   */
  reevaluacionPendiente: boolean;
  /** Desde cuándo toca la próxima reevaluación (con el aplazamiento, si lo hay); `null` sin ninguna evaluación. */
  proximaReevaluacion: string | null;
  /** La unidad del currículo en la que está (`null` si el idioma no tiene currículo). */
  unidadActual: UnidadActual | null;
  /** Qué sesión toca hoy (`recomendarSesion` en `curriculo.ts`). */
  sesionRecomendada: SesionRecomendada;
  creadoEn: string;
}

/** Lo justo de una unidad del currículo para nombrarla. */
export interface UnidadResumen {
  id: string;
  /** Identificador estable dentro del idioma (`a1-01-saludos-y-presentaciones`). */
  clave: string;
  nivel: NivelMcer;
  titulo: string;
}

/** La unidad en la que está el perfil, con su estado. */
export interface UnidadActual extends UnidadResumen {
  estado: EstadoUnidad;
}

/** Una unidad del currículo con su estado para el perfil (`GET /api/perfiles/:id/curriculo`). */
export interface UnidadCurriculo extends UnidadResumen {
  /** Posición en el currículo del idioma (desde 1). */
  orden: number;
  objetivos: string[];
  estado: EstadoUnidad;
}

/** «La sesión de hoy» de un perfil. */
export interface SesionRecomendada {
  tipo: TipoSesion;
  /** En una lección, la unidad que se va a trabajar; en el resto, `null`. */
  unidad: UnidadResumen | null;
}

export interface Mensaje {
  id: string;
  orden: number;
  rol: RolMensaje;
  contenido: string;
  creadoEn: string;
  /** La API lo manda siempre (`texto` en los del tutor); solo falta en los mensajes provisionales de la web. */
  origen?: OrigenMensaje;
}

export interface Sesion {
  id: string;
  perfilId: string;
  tipo: TipoSesion;
  estado: EstadoSesion;
  iniciadaEn: string;
  finalizadaEn: string | null;
  duracionSegundos: number | null;
  resumen: string | null;
  tareaManana: string | null;
}

export interface ErrorRegistrado {
  id: string;
  categoria: string;
  clavePatron: string;
  dicho: string;
  correccion: string;
  explicacion: string;
  vecesVisto: number;
  primeraVez: string;
  ultimaVez: string;
  estado: EstadoError;
}

/**
 * Una tarjeta de vocabulario con su estado de FSRS (`fsrs.ts`). Con él, la web calcula el intervalo que daría
 * cada nota antes de contestar (solo para enseñarlo: quien decide es la API).
 */
export interface TarjetaVocabulario {
  id: string;
  expresion: string;
  traduccion: string;
  ejemplo: string;
  estado: EstadoTarjeta;
  /** Cuándo toca repasarla. */
  vence: string;
  /** En días; 0 en una tarjeta nueva. */
  estabilidad: number;
  /** De 1 a 10; 0 en una tarjeta nueva. */
  dificultad: number;
  ultimoRepaso: string | null;
  repeticiones: number;
  lapsos: number;
  creadaEn: string;
}

/** Un error detectado en una sesión concreta (parte de `Analisis`). */
export interface ErrorDetectado {
  clavePatron: string;
  categoria: string;
  dicho: string;
  correccion: string;
  explicacion: string;
  gravedad: GravedadError;
  nuevo: boolean;
}

/** Una expresión aprendida en la sesión, candidata a tarjeta de vocabulario. */
export interface ExpresionNueva {
  expresion: string;
  traduccion: string;
  ejemplo: string;
}

/** Análisis de una sesión de conversación (respuesta de `finalizar` y de `GET /api/sesiones/:id`). */
export interface Analisis {
  /** En español. */
  resumen: string;
  /** En español. */
  tareaManana: string;
  puntosFuertes: string[];
  /** Los detectados en esta sesión. */
  errores: ErrorDetectado[];
  expresionesNuevas: ExpresionNueva[];
  /** `clavePatron` de los errores que han pasado a superado con esta sesión. */
  erroresSuperados: string[];
  /**
   * En español: notas prudentes sobre palabras que el reconocimiento de voz entendió con poca confianza (desde
   * `analisis/v3`; vacía si no hubo turnos por voz). No está en los análisis anteriores.
   */
  pronunciacion?: string[];
}

/**
 * Lo que dice el análisis de una lección sobre su unidad (respuesta de `finalizar` y de `GET /api/sesiones/:id`
 * en una sesión `leccion`).
 */
export interface ResultadoLeccion {
  /** La unidad que se trabajó (`null` si ya no está en el currículo). */
  unidad: UnidadResumen | null;
  /** Si demostró los objetivos de la unidad: entonces la unidad pasa a `completada`. */
  objetivosCumplidos: boolean;
  /** En español: por qué sí o por qué no. */
  porQue: string;
  /**
   * La unidad en curso del perfil tras la lección: la siguiente si se completó la que estaba en curso; si no, la
   * misma. `null` si no queda ninguna por hacer.
   */
  unidadSiguiente: UnidadResumen | null;
}

/** El nivel de una destreza (o el global) antes y después de una reevaluación. */
export interface CambioDestreza {
  antes: NivelMcer | null;
  ahora: NivelMcer | null;
  cambio: CambioNivel;
}

/** Qué ha cambiado en una reevaluación respecto a los niveles de los que partía (`reevaluacion.ts`). */
export interface ComparacionEvaluacion {
  /** Los niveles del perfil al hacer la reevaluación (los de la evaluación anterior). */
  anteriores: Niveles;
  /** Una por destreza, en el orden de `DESTREZAS`. */
  destrezas: (CambioDestreza & { destreza: Destreza })[];
  global: CambioDestreza;
  /** En español, con ejemplos de la prueba: qué ha cambiado y en qué. */
  comentario: string;
}

/** Resultado de una sesión de evaluación. */
export interface Evaluacion {
  id: string;
  tipo: TipoEvaluacion;
  niveles: Niveles;
  justificacion: string;
  /** Solo en una reevaluación (desde la fase 4); `null` en la inicial y en las reevaluaciones anteriores a ella. */
  comparacion: ComparacionEvaluacion | null;
  creadaEn: string;
}

// ---- Voz (fase 2) ----

/** Lo que ofrece esta instalación (`GET /api/capacidades`): la web enseña el micrófono solo con `voz`. */
export interface Capacidades {
  voz: boolean;
}

/** Una palabra que el reconocimiento de voz entendió con poca confianza (0–1). */
export interface PalabraDudosa {
  palabra: string;
  confianza: number;
}

/** Respuesta de `POST /api/sesiones/:id/transcripcion`. No se guarda nada hasta que se envía el mensaje. */
export interface Transcripcion {
  texto: string;
  /** Media de la confianza de las palabras (0–1); 0 si no se ha entendido nada. */
  confianzaMedia: number;
  palabrasDudosas: PalabraDudosa[];
}

// ---- Errores de la API ----

/** Cuerpo de toda respuesta de error: `{ error: { codigo, mensaje, campos? } }`. */
export interface CuerpoError {
  error: {
    codigo: string;
    mensaje: string;
    /** Solo en `400 datos_invalidos`: mensaje por campo. */
    campos?: Record<string, string>;
  };
}

// ---- Streaming de la respuesta del tutor (SSE) ----

export interface EventoDelta {
  tipo: "delta";
  texto: string;
}

export interface EventoFin {
  tipo: "fin";
  mensajeUsuario: Mensaje;
  mensajeTutor: Mensaje;
}

export interface EventoError {
  tipo: "error";
  codigo: string;
  mensaje: string;
}

/** Eventos de `POST /api/sesiones/:id/mensajes`. Siempre termina con `fin` o `error`. */
export type EventoTutor = EventoDelta | EventoFin | EventoError;
