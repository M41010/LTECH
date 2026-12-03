/**
 * Servicio de voz falso para las pruebas: un servidor HTTP local con el contrato de `voz/README.md` (`/salud`,
 * `/transcribir`, `/sintetizar`), que apunta lo que recibe y responde lo que se le pida. Así las pruebas de la API no
 * necesitan los modelos ni salen a la red.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { RespuestaTranscribir } from "../voz/servicio.js";

export type PeticionVoz = { metodo: string; ruta: string; idioma: string | null; tipo: string; bytes: number; json?: unknown };

/** Qué responde: bien, ocupado (503), un error del contrato (`{ estado, codigo }`) o se cae (500 sin JSON). */
export type ModoVoz = "bien" | "ocupada" | "caida" | { estado: number; codigo: string };

/** Audio Ogg de mentira: la firma y unos bytes. */
export const OGG_FALSO = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(60, 7)]);
/** Audio WAV de mentira: la firma RIFF/WAVE y unos bytes. */
export const WAV_FALSO = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4, 0), Buffer.from("WAVE"), Buffer.alloc(60, 9)]);

/** «I'd like a coffee please», con «coffee» dudosa (0,32). */
export const TRANSCRIPCION_FALSA: RespuestaTranscribir = {
  texto: " I'd like a coffee please",
  idioma: "en",
  duracionSegundos: 2.1,
  segmentos: [
    {
      inicio: 0,
      fin: 2.1,
      texto: " I'd like a coffee please",
      confianza: 0.76,
      palabras: [
        { inicio: 0, fin: 0.3, texto: " I'd", confianza: 0.94 },
        { inicio: 0.3, fin: 0.6, texto: " like", confianza: 0.91 },
        { inicio: 0.6, fin: 0.7, texto: " a", confianza: 0.88 },
        { inicio: 0.7, fin: 1.3, texto: " coffee", confianza: 0.32 },
        { inicio: 1.3, fin: 2.1, texto: " please", confianza: 0.77 },
      ],
    },
  ],
};

export type ServidorVozFalso = {
  url: string;
  peticiones: PeticionVoz[];
  estado: { modo: ModoVoz; salud: boolean; transcripcion: RespuestaTranscribir };
  cerrar: () => Promise<void>;
};

function leer(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const trozos: Buffer[] = [];
    req.on("data", (t: Buffer) => trozos.push(t));
    req.on("end", () => resolve(Buffer.concat(trozos)));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, estado: number, cuerpo: unknown): void {
  res.writeHead(estado, { "Content-Type": "application/json" });
  res.end(JSON.stringify(cuerpo));
}

export async function levantarVozFalsa(): Promise<ServidorVozFalso> {
  const peticiones: PeticionVoz[] = [];
  const estado: ServidorVozFalso["estado"] = { modo: "bien", salud: true, transcripcion: TRANSCRIPCION_FALSA };

  const servidor = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://voz");
      const cuerpo = await leer(req);
      const tipo = req.headers["content-type"] ?? "";
      const peticion: PeticionVoz = { metodo: req.method ?? "", ruta: url.pathname, idioma: url.searchParams.get("idioma"), tipo, bytes: cuerpo.length };
      if (tipo.startsWith("application/json")) peticion.json = JSON.parse(cuerpo.toString("utf8")) as unknown;
      peticiones.push(peticion);

      if (url.pathname === "/salud") {
        if (estado.salud) json(res, 200, { estado: "ok" });
        else json(res, 503, { error: { codigo: "error_interno", mensaje: "no" } });
        return;
      }
      const modo = estado.modo;
      if (modo === "ocupada") return json(res, 503, { error: { codigo: "voz_ocupada", mensaje: "Ocupado" } });
      if (modo === "caida") {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Traceback (most recent call last): …");
        return;
      }
      if (typeof modo === "object") return json(res, modo.estado, { error: { codigo: modo.codigo, mensaje: "Error del servicio" } });
      if (url.pathname === "/transcribir") return json(res, 200, estado.transcripcion);
      if (url.pathname === "/sintetizar") {
        const wav = (peticion.json as { formato?: unknown } | undefined)?.formato === "wav";
        res.writeHead(200, { "Content-Type": wav ? "audio/wav" : "audio/ogg", "X-Duracion-Segundos": "1.5", "X-Voz": "falsa" });
        res.end(wav ? WAV_FALSO : OGG_FALSO);
        return;
      }
      json(res, 404, { error: { codigo: "no_encontrado", mensaje: "No existe" } });
    })();
  });
  servidor.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => servidor.once("listening", resolve));
  return {
    url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`,
    peticiones,
    estado,
    cerrar: () =>
      new Promise((resolve) => {
        servidor.closeAllConnections();
        servidor.close(() => resolve());
      }),
  };
}
