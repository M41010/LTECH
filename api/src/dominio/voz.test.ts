import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RespuestaTranscribir } from "../voz/servicio.js";
import {
  contarTurnosVoz,
  dudosasDelMensaje,
  esquemaPalabrasDudosas,
  limpiarPalabra,
  lineasPronunciacion,
  MAX_PALABRAS_DUDOSAS,
  resumirTranscripcion,
} from "./voz.js";

const palabra = (texto: string, confianza: number) => ({ inicio: 0, fin: 0.5, texto, confianza });

const SEGMENTO = {
  inicio: 0,
  fin: 2.4,
  texto: " I'd like a coffee, please.",
  confianza: 0.7,
  palabras: [palabra(" I'd", 0.95), palabra(" like", 0.9), palabra(" a", 0.4), palabra(" coffee,", 0.35), palabra(" please.", 0.81), palabra(" Coffee", 0.5)],
};
const RESPUESTA: RespuestaTranscribir = { texto: "  I'd like a  coffee,\nplease. ", idioma: "en", duracionSegundos: 2.4, segmentos: [SEGMENTO] };

describe("voz: resumen de la transcripción", () => {
  it("texto limpio, confianza media y dudosas sin puntuación, sin repetir (la confianza más baja) y en orden", () => {
    assert.deepEqual(resumirTranscripcion(RESPUESTA), {
      texto: "I'd like a coffee, please.",
      confianzaMedia: 0.65,
      palabrasDudosas: [
        { palabra: "a", confianza: 0.4 },
        { palabra: "coffee", confianza: 0.35 },
      ],
    });
  });

  it("sin palabras (silencio), texto vacío y confianza 0", () => {
    assert.deepEqual(resumirTranscripcion({ texto: "", idioma: "en", duracionSegundos: 1, segmentos: [] }), {
      texto: "",
      confianzaMedia: 0,
      palabrasDudosas: [],
    });
  });

  it("como mucho MAX_PALABRAS_DUDOSAS", () => {
    const palabras = Array.from({ length: 50 }, (_, i) => palabra(` w${i}`, 0.1));
    const r = resumirTranscripcion({ ...RESPUESTA, segmentos: [{ ...SEGMENTO, palabras }] });
    assert.equal(r.palabrasDudosas.length, MAX_PALABRAS_DUDOSAS);
  });

  it("limpiarPalabra quita espacios y puntuación de los bordes, no los apóstrofos de dentro", () => {
    assert.equal(limpiarPalabra(" ¿aujourd'hui?"), "aujourd'hui");
    assert.equal(limpiarPalabra(" «perché»,"), "perché");
    assert.equal(limpiarPalabra(" ..."), "");
  });
});

describe("voz: palabras dudosas del mensaje enviado", () => {
  it("solo las que siguen en el texto (sin distinguir mayúsculas ni el tipo de apóstrofo), sin repetir", () => {
    const dudosas = [
      { palabra: "coffee", confianza: 0.35 },
      { palabra: "tea", confianza: 0.3 },
      { palabra: "I’d", confianza: 0.5 },
      { palabra: "Coffee", confianza: 0.2 },
    ];
    assert.deepEqual(dudosasDelMensaje("I'd like a COFFEE, please", dudosas), [
      { palabra: "coffee", confianza: 0.35 },
      { palabra: "I’d", confianza: 0.5 },
    ]);
    assert.deepEqual(dudosasDelMensaje("Nada que ver", dudosas), []);
  });

  it("el esquema acepta lo que manda la web y rechaza lo raro", () => {
    assert.ok(esquemaPalabrasDudosas.safeParse([{ palabra: "x", confianza: 0.2 }]).success);
    assert.ok(!esquemaPalabrasDudosas.safeParse([{ palabra: "x", confianza: 2 }]).success);
    assert.ok(!esquemaPalabrasDudosas.safeParse([{ palabra: "  ", confianza: 0.2 }]).success);
    assert.ok(!esquemaPalabrasDudosas.safeParse([{ palabra: "x".repeat(61), confianza: 0.2 }]).success);
    assert.ok(!esquemaPalabrasDudosas.safeParse(Array(31).fill({ palabra: "x", confianza: 0.2 })).success);
  });
});

describe("voz: lo que se cuenta a los prompts", () => {
  const mensajes = [
    { rol: "tutor" as const },
    { rol: "usuario" as const, origen: "voz" as const, palabrasDudosas: [] },
    { rol: "usuario" as const, origen: "texto" as const },
    { rol: "usuario" as const, origen: "voz" as const, palabrasDudosas: [{ palabra: "three", confianza: 0.456 }] },
  ];

  it("cuenta las intervenciones del alumno y las dictadas", () => {
    assert.deepEqual(contarTurnosVoz(mensajes), { alumno: 3, voz: 2 });
  });

  it("una línea por intervención por voz con dudosas, numerada entre las dictadas", () => {
    assert.deepEqual(lineasPronunciacion(mensajes), ["- Intervención por voz n.º 2: «three» (46 %)"]);
  });
});
