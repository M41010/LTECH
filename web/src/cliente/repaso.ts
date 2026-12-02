/**
 * Sesión de repaso de vocabulario, sin React (se prueba sin navegador): el estado como reducer, los atajos de
 * teclado y el intervalo que daría cada nota.
 *
 * Una tarjeta: se enseña la expresión («pregunta») → «Mostrar respuesta» (espacio) enseña la traducción y el
 * ejemplo («respuesta») → una nota (1–4) la manda a la API («enviando») → la siguiente, o el final. Si el envío
 * falla, la tarjeta se queda («fallo») con la respuesta a la vista: se reintenta con la misma nota o con otra.
 * Si la API dice que ese repaso ya estaba guardado (`tarjeta_ya_repasada`, p. ej. un reintento de algo que sí
 * llegó), cuenta como hecho; si la tarjeta ya no existe (404, borrada en otra pestaña), se salta.
 *
 * Los intervalos de los botones se calculan aquí con `repasar` del núcleo, igual que en la API, pero solo para
 * enseñarlos: el resultado que vale es el que devuelve la API.
 */
import { type EstadoFsrs, NOTAS, type Nota, repasar } from "@/lib/fsrs";
import type { TarjetaVocabulario } from "@/lib/tipos";

// ---- Intervalos ----

export function estadoFsrsDeTarjeta(tarjeta: TarjetaVocabulario): EstadoFsrs {
  return {
    estabilidad: tarjeta.estabilidad,
    dificultad: tarjeta.dificultad,
    vence: new Date(tarjeta.vence),
    ultimoRepaso: tarjeta.ultimoRepaso ? new Date(tarjeta.ultimoRepaso) : null,
    repeticiones: tarjeta.repeticiones,
    lapsos: tarjeta.lapsos,
    estado: tarjeta.estado,
  };
}

/**
 * Días hasta el siguiente repaso con cada nota, como los calcularía la API ahora. `null` si la tarjeta trae
 * datos con los que `repasar` no puede (entonces los botones van sin intervalo). Si el reloj del navegador va
 * por detrás del último repaso, se cuenta desde el último repaso (como hace la API).
 */
export function intervalosPorNota(tarjeta: TarjetaVocabulario, ahora: Date): Record<Nota, number> | null {
  try {
    const estado = estadoFsrsDeTarjeta(tarjeta);
    const momento = estado.ultimoRepaso && estado.ultimoRepaso > ahora ? estado.ultimoRepaso : ahora;
    const intervalos = {} as Record<Nota, number>;
    for (const nota of NOTAS) intervalos[nota] = repasar(estado, nota, momento).registro.intervaloDias;
    return intervalos;
  } catch {
    return null;
  }
}

const numero = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

/** «10 min», «2 h», «1 día», «12 días», «3 meses», «1,5 años». */
export function formatearIntervalo(dias: number): string {
  if (!Number.isFinite(dias) || dias < 0) return "";
  if (dias < 1) {
    const minutos = Math.max(1, Math.round(dias * 1440));
    if (minutos < 60) return `${minutos} min`;
    return `${Math.round(minutos / 60)} h`;
  }
  const enteros = Math.round(dias);
  if (enteros < 30) return enteros === 1 ? "1 día" : `${enteros} días`;
  if (dias < 365) {
    const meses = Math.round(dias / 30.4);
    return meses === 1 ? "1 mes" : `${meses} meses`;
  }
  const anos = Math.round((dias / 365) * 10) / 10;
  return anos === 1 ? "1 año" : `${numero.format(anos)} años`;
}

// ---- Estado de la sesión ----

export type FaseRepaso = "pregunta" | "respuesta" | "enviando" | "fallo" | "fin";

export interface EstadoRepaso {
  /** Las tarjetas de esta tanda, en el orden en que se repasan. */
  cola: TarjetaVocabulario[];
  /** La que está en pantalla (igual a `cola.length` al terminar). */
  indice: number;
  fase: FaseRepaso;
  /** La nota que se está enviando, o la que falló (para reintentar). */
  nota: Nota | null;
  /** Mensaje del último fallo, en español. */
  fallo: string | null;
  /** Cuántas se han contestado con cada nota. */
  recuento: Record<Nota, number>;
  /** Las que ya no existían al enviarlas (borradas en otra pestaña). */
  omitidas: number;
}

export type AccionRepaso =
  | { tipo: "mostrar" }
  | { tipo: "enviar"; nota: Nota }
  /** La API guardó el repaso (o ya estaba guardado). */
  | { tipo: "repasada" }
  /** La tarjeta ya no existe: se salta. */
  | { tipo: "omitida" }
  | { tipo: "fallo"; mensaje: string }
  /** Otra tanda (al empezar o «Seguir repasando»). */
  | { tipo: "empezar"; cola: TarjetaVocabulario[] };

const recuentoVacio = (): Record<Nota, number> => ({ 1: 0, 2: 0, 3: 0, 4: 0 });

export function estadoInicialRepaso(cola: TarjetaVocabulario[]): EstadoRepaso {
  return { cola, indice: 0, fase: cola.length ? "pregunta" : "fin", nota: null, fallo: null, recuento: recuentoVacio(), omitidas: 0 };
}

function siguiente(estado: EstadoRepaso, cambios: Partial<EstadoRepaso>): EstadoRepaso {
  const indice = estado.indice + 1;
  return { ...estado, ...cambios, indice, fase: indice < estado.cola.length ? "pregunta" : "fin", nota: null, fallo: null };
}

export function reducirRepaso(estado: EstadoRepaso, accion: AccionRepaso): EstadoRepaso {
  switch (accion.tipo) {
    case "empezar":
      return estadoInicialRepaso(accion.cola);
    case "mostrar":
      return estado.fase === "pregunta" ? { ...estado, fase: "respuesta" } : estado;
    case "enviar":
      // Solo con la respuesta a la vista, y una a la vez (un doble clic no manda dos repasos).
      if (estado.fase !== "respuesta" && estado.fase !== "fallo") return estado;
      return { ...estado, fase: "enviando", nota: accion.nota, fallo: null };
    case "repasada": {
      if (estado.fase !== "enviando" || estado.nota === null) return estado;
      return siguiente(estado, { recuento: { ...estado.recuento, [estado.nota]: estado.recuento[estado.nota] + 1 } });
    }
    case "omitida":
      return estado.fase === "enviando" ? siguiente(estado, { omitidas: estado.omitidas + 1 }) : estado;
    case "fallo":
      return estado.fase === "enviando" ? { ...estado, fase: "fallo", fallo: accion.mensaje } : estado;
  }
}

/** La tarjeta en pantalla, o `null` al terminar. */
export function tarjetaActual(estado: EstadoRepaso): TarjetaVocabulario | null {
  return estado.fase === "fin" ? null : (estado.cola[estado.indice] ?? null);
}

/** Cuántas se han contestado (sin las omitidas). */
export function repasadas(estado: EstadoRepaso): number {
  return NOTAS.reduce((suma, nota) => suma + estado.recuento[nota], 0);
}

/** Qué hacer con el resultado de enviar una nota. */
export function accionTrasError(codigo: string, estado: number, mensaje: string): AccionRepaso {
  if (codigo === "tarjeta_ya_repasada") return { tipo: "repasada" };
  if (estado === 404) return { tipo: "omitida" };
  return { tipo: "fallo", mensaje };
}

// ---- Atajos de teclado ----

export interface Tecla {
  /** `KeyboardEvent.key`. */
  tecla: string;
  /** Ctrl, Alt o Meta pulsadas: es un atajo del navegador, no nuestro. */
  modificadores: boolean;
  /** El foco está en un campo de texto o en un diálogo: las teclas son suyas. */
  enCampo: boolean;
  /** El foco está en un botón o un enlace: espacio e Intro ya los activan. */
  enControl: boolean;
}

export type AccionTecla = { tipo: "mostrar" } | { tipo: "nota"; nota: Nota };

/**
 * Espacio (o Intro) muestra la respuesta; 1–4 contestan cuando la respuesta está a la vista (también tras un
 * fallo, para reintentar). `null` si la tecla no es nuestra.
 */
export function accionDeTecla(fase: FaseRepaso, { tecla, modificadores, enCampo, enControl }: Tecla): AccionTecla | null {
  if (modificadores || enCampo) return null;
  if (fase === "pregunta" && (tecla === " " || tecla === "Enter") && !enControl) return { tipo: "mostrar" };
  if (fase === "respuesta" || fase === "fallo") {
    const nota = Number(tecla);
    if (tecla.length === 1 && (NOTAS as readonly number[]).includes(nota)) return { tipo: "nota", nota: nota as Nota };
  }
  return null;
}
