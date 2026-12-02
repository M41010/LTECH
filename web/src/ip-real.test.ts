import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

type IncomingLike = { headers: Record<string, string | undefined>; socket: { remoteAddress?: string } };
const requerir = createRequire(import.meta.url);
const { fijarIpReal } = requerir("../ip-real.cjs") as { fijarIpReal: (req: IncomingLike) => void };
// Por require: el import ESM de node:http no ve el createServer que sustituye ip-real.cjs.
const { createServer } = requerir("node:http") as typeof import("node:http");

describe("ip-real.cjs: la IP que ve la API la pone la web, no el cliente", () => {
  it("borra X-Forwarded-For, X-Real-IP y Forwarded del cliente y pone la IP del socket", () => {
    const req: IncomingLike = {
      headers: { "x-forwarded-for": "6.6.6.6, 7.7.7.7", "x-real-ip": "8.8.8.8", forwarded: "for=9.9.9.9", host: "x" },
      socket: { remoteAddress: "::ffff:203.0.113.7" },
    };
    fijarIpReal(req);
    expect(req.headers).toEqual({ "x-forwarded-for": "203.0.113.7", host: "x" });
  });

  it("deja las IPv6 tal cual y no inventa nada sin socket", () => {
    const v6: IncomingLike = { headers: {}, socket: { remoteAddress: "2001:db8::1" } };
    fijarIpReal(v6);
    expect(v6.headers["x-forwarded-for"]).toBe("2001:db8::1");
    const sin: IncomingLike = { headers: { "x-forwarded-for": "6.6.6.6" }, socket: {} };
    fijarIpReal(sin);
    expect(sin.headers).toEqual({});
  });

  it("se engancha a los servidores HTTP antes que su propio manejador", async () => {
    const servidor = createServer((req, res) => res.end(String(req.headers["x-forwarded-for"])));
    await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
    const { port } = servidor.address() as AddressInfo;
    const visto = await new Promise<string>((resolve, reject) => {
      const peticion = request({ port, host: "127.0.0.1", headers: { "X-Forwarded-For": "6.6.6.6", "X-Real-IP": "7.7.7.7" } }, (res) => {
        let cuerpo = "";
        res.on("data", (trozo: Buffer) => (cuerpo += trozo.toString()));
        res.on("end", () => resolve(cuerpo));
      });
      peticion.on("error", reject);
      peticion.end();
    });
    servidor.close();
    expect(visto).toBe("127.0.0.1");
  });
});
