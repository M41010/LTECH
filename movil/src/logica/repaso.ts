/**
 * Repaso de vocabulario en la app, sin React: el estado como reducer, qué hacer con cada error y el intervalo que
 * daría cada nota. El modelo es el de la web (`web/src/cliente/repaso.ts`), sin los atajos de teclado: en el teléfono
 * se contesta con cuatro botones grandes.
 *
 * Una tarjeta: se enseña la expresión («pregunta») → «Mostrar respuesta» → una nota (1–4) la manda a la API
 * (`POST /api/tarjetas/:id/repaso` con `venceVisto`, «enviando») → la siguiente, o el final. Si el envío falla, la
 * tarjeta se queda («fallo») con la respuesta a la vista y se reintenta. Si la API dice que ese repaso ya estaba
 * guardado (`409 tarjeta_ya_repasada`, un reintento de algo que sí llegó), cuenta como hecho; si la tarjeta ya no
 * existe (404), se salta.
 */
import { type EstadoFsrs, NOTAS, type Nota, repasar } from "@nucleo/fsrs";
import type { TarjetaVocabulario } from "@nucleo/tipos";

// ---- Intervalos (solo para enseñarlos: el que vale es el de la API) ----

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

/** Días hasta el siguiente repaso con cada nota, como los calcularía la API ahora; `null` si no se puede calcular. */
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

/** «10 min», «2 h», «1 día», «12 días», «3 meses», «1,5 años». */
export function formatearIntervalo(dias: number): string {
  if (!Number.isFinite(dias) || dias < 0) return "";
  if (dias < 1) {
    const minutos = Math.max(1, Math.round(dias * 1440));
    return minutos < 60 ? `${minutos} min` : `${Math.round(minutos / 60)} h`;
  }
  const enteros = Math.round(dias);
  if (enteros < 30) return enteros === 1 ? "1 día" : `${enteros} días`;
  if (dias < 365) {
    const meses = Math.round(dias / 30.4);
    return meses === 1 ? "1 mes" : `${meses} meses`;
  }
  const anos = Math.round((dias / 365) * 10) / 10;
  return anos === 1 ? "1 año" : `${String(anos).replace(".", ",")} años`;
}

// ---- Estado de la sesión de repaso ----

export type FaseRepaso = "pregunta" | "respuesta" | "enviando" | "fallo" | "fin";

export interface EstadoRepaso {
  /** Las tarjetas de esta tanda (copiadas al empezar: no cambian aunque se vuelva a pedir la lista). */
  cola: TarjetaVocabulario[];
  /** La que está en pantalla (igual a `cola.length` al terminar). */
  indice: number;
  fase: FaseRepaso;
  /** La nota que se está enviando, o la que falló. */
  nota: Nota | null;
  fallo: string | null;
  recuento: Record<Nota, number>;
  /** Las que ya no existían al enviarlas. */
  omitidas: number;
}

export type AccionRepaso =
  | { tipo: "empezar"; cola: TarjetaVocabulario[] }
  | { tipo: "mostrar" }
  | { tipo: "enviar"; nota: Nota }
  | { tipo: "repasada" }
  | { tipo: "omitida" }
  | { tipo: "fallo"; mensaje: string };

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
      // Solo con la respuesta a la vista, y una a la vez (dos toques rápidos no mandan dos repasos).
      if (estado.fase !== "respuesta" && estado.fase !== "fallo") return estado;
      return { ...estado, fase: "enviando", nota: accion.nota, fallo: null };
    case "repasada":
      if (estado.fase !== "enviando" || estado.nota === null) return estado;
      return siguiente(estado, { recuento: { ...estado.recuento, [estado.nota]: estado.recuento[estado.nota] + 1 } });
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

/** Qué hacer con un error al enviar una nota. */
export function accionTrasError(codigo: string, estadoHttp: number, mensaje: string): AccionRepaso {
  if (codigo === "tarjeta_ya_repasada") return { tipo: "repasada" };
  if (estadoHttp === 404) return { tipo: "omitida" };
  return { tipo: "fallo", mensaje };
}

/** El cuerpo de `POST /api/tarjetas/:id/repaso`: la nota y el `vence` que se vio (para no contar dos veces). */
export function cuerpoRepaso(tarjeta: Pick<TarjetaVocabulario, "vence">, nota: Nota): { nota: Nota; venceVisto: string } {
  return { nota, venceVisto: tarjeta.vence };
}
