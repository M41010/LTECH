import { describe, expect, it } from "vitest";
import { crearClienteApi, ErrorApi, type FetchApi, type PeticionHttp, type RespuestaHttp } from "./api";
import {
  codigoDeInvitacion,
  comprobarExportacion,
  confirmaBorrado,
  cuerpoRegistro,
  descargarExportacion,
  erroresRegistro,
  MENSAJE_EXPORTACION_INCOMPLETA,
  nombreArchivoExportacion,
  PLAZO_EXPORTACION_MS,
  problemaContrasenaNueva,
  problemasRegistro,
  textoContrasenaCambiada,
} from "./cuenta";

function respuesta(estado: number, texto: string, cabeceras: Record<string, string> = {}): RespuestaHttp {
  const mapa = new Map(Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: estado >= 200 && estado < 300, status: estado, headers: { get: (n) => mapa.get(n.toLowerCase()) ?? null }, text: async () => texto };
}

const BASE = "http://192.168.1.20:3300";
const TOKEN = "t".repeat(43);
const HOY = new Date(2026, 11, 3, 10, 0);
const EXPORTACION = JSON.stringify({ formato: "ltech-exportacion/1", exportadoEn: "2026-12-03T09:00:00.000Z", cuenta: { correo: "a@b.c" }, perfiles: [] });

describe("cuenta: crear la cuenta con invitación", () => {
  it("saca el código de la invitación del enlace entero o lo toma tal cual", () => {
    expect(codigoDeInvitacion("  abc_DEF-123  ")).toBe("abc_DEF-123");
    expect(codigoDeInvitacion("https://ltech.ejemplo/registro?invitacion=abc_DEF-123")).toBe("abc_DEF-123");
    expect(codigoDeInvitacion("https://ltech.ejemplo/registro?x=1&invitacion=abc%2Dz#arriba")).toBe("abc-z");
    expect(codigoDeInvitacion("   ")).toBeUndefined();
  });

  it("comprueba lo básico antes de mandar: nombre, correo, longitud y que las contraseñas coincidan", () => {
    const bien = { nombre: "Irene", correo: "irene@ejemplo.test", contrasena: "naranja-puente-nube", repetida: "naranja-puente-nube", invitacion: "" };
    expect(problemasRegistro(bien)).toEqual({});
    expect(problemasRegistro({ ...bien, nombre: " ", correo: "" })).toEqual({ nombre: "Escribe tu nombre.", correo: "Escribe tu correo." });
    expect(problemasRegistro({ ...bien, contrasena: "corta", repetida: "corta" }).contrasena).toMatch(/al menos 12/);
    expect(problemasRegistro({ ...bien, repetida: "otra-cosa-distinta" }).repetida).toMatch(/no coinciden/);
  });

  it("reparte los fallos del alta: por campo, la invitación junto a su campo, y si pide el código de la primera cuenta", () => {
    const porCampo = erroresRegistro(new ErrorApi({ estado: 400, codigo: "datos_invalidos", mensaje: "Revisa los datos.", campos: { contrasena: "Es conocida.", raro: "x" } }));
    expect(porCampo).toEqual({ campos: { contrasena: "Es conocida." }, general: null, pideToken: false });
    const invitacion = erroresRegistro(new ErrorApi({ estado: 403, codigo: "invitacion_no_valida", mensaje: "La invitación ya se ha usado." }));
    expect(invitacion.campos.invitacion).toBe("La invitación ya se ha usado.");
    const primera = erroresRegistro(
      new ErrorApi({ estado: 403, codigo: "token_primera_cuenta", mensaje: "Falta el código.", campos: { tokenPrimeraCuenta: "El código no es correcto." } }),
    );
    expect(primera).toMatchObject({ pideToken: true, campos: { tokenPrimeraCuenta: "El código no es correcto." } });
    const correoEnUso = erroresRegistro(new ErrorApi({ estado: 409, codigo: "correo_en_uso", mensaje: "Ya hay una cuenta con este correo." }));
    expect(correoEnUso).toEqual({ campos: {}, general: "Ya hay una cuenta con este correo.", pideToken: false });
  });

  it("el cuerpo va con cliente movil, sin invitación ni código si están vacíos", () => {
    const datos = { nombre: " Irene ", correo: " irene@ejemplo.test ", contrasena: " con espacios ", repetida: " con espacios ", invitacion: "" };
    expect(cuerpoRegistro(datos)).toEqual({ nombre: "Irene", correo: "irene@ejemplo.test", contrasena: " con espacios ", cliente: "movil" });
    expect(cuerpoRegistro({ ...datos, invitacion: "…/registro?invitacion=xyz", tokenPrimeraCuenta: " codigo " })).toMatchObject({
      invitacion: "xyz",
      tokenPrimeraCuenta: "codigo",
    });
  });
});

describe("cuenta: contraseña y borrado", () => {
  it("la contraseña nueva necesita 12 caracteres y repetirla igual", () => {
    expect(problemaContrasenaNueva("doce-caracte", "doce-caracte")).toBeNull();
    expect(problemaContrasenaNueva("once-caract", "once-caract")?.campo).toBe("nueva");
    expect(problemaContrasenaNueva("doce-caracte", "doce-caractE")?.campo).toBe("repetida");
  });

  it("el aviso dice cuántas sesiones se han cerrado en otros dispositivos", () => {
    expect(textoContrasenaCambiada(0)).toBe("Contraseña cambiada. No tenías otras sesiones abiertas.");
    expect(textoContrasenaCambiada(1)).toMatch(/se ha cerrado 1 sesión; esta sigue abierta/);
    expect(textoContrasenaCambiada(3)).toMatch(/se han cerrado 3 sesiones/);
  });

  it("borrar solo se confirma escribiendo BORRAR", () => {
    expect(confirmaBorrado("BORRAR")).toBe(true);
    expect(confirmaBorrado("  borrar ")).toBe(true);
    expect(confirmaBorrado("borra")).toBe(false);
    expect(confirmaBorrado("")).toBe(false);
  });
});

describe("cuenta: exportar mis datos", () => {
  it("el nombre sale de Content-Disposition, limpio y en .json; si no, uno con la fecha", () => {
    expect(nombreArchivoExportacion('attachment; filename="ltech-mis-datos-2026-12-03.json"', HOY)).toBe("ltech-mis-datos-2026-12-03.json");
    expect(nombreArchivoExportacion('attachment; filename="../../secreto"', HOY)).toBe("secreto.json");
    expect(nombreArchivoExportacion(null, HOY)).toBe("ltech-mis-datos-2026-12-03.json");
    expect(nombreArchivoExportacion('attachment; filename="///"', HOY)).toBe("ltech-mis-datos-2026-12-03.json");
  });

  it("un archivo cortado a mitad (JSON no válido) o que no es de LTECH no se da por bueno", () => {
    expect(() => comprobarExportacion(EXPORTACION)).not.toThrow();
    expect(() => comprobarExportacion(EXPORTACION.slice(0, 40))).toThrow(MENSAJE_EXPORTACION_INCOMPLETA);
    expect(() => comprobarExportacion("<html>proxy</html>")).toThrow(ErrorApi);
    expect(() => comprobarExportacion('{"hola":1}')).toThrow(/no es una exportación de LTECH/);
  });

  it("la descarga va con Bearer, con un plazo más largo, y devuelve el nombre y el contenido", async () => {
    const llamadas: { url: string; peticion: PeticionHttp }[] = [];
    const fetch: FetchApi = async (url, peticion) => {
      llamadas.push({ url, peticion });
      return respuesta(200, EXPORTACION, { "Content-Disposition": 'attachment; filename="ltech-mis-datos-2026-12-02.json"' });
    };
    const api = crearClienteApi({ base: BASE, token: TOKEN, fetch });
    const exportacion = await descargarExportacion(api, HOY);
    expect(exportacion).toEqual({ nombre: "ltech-mis-datos-2026-12-02.json", contenido: EXPORTACION });
    expect(llamadas[0]?.url).toBe(`${BASE}/api/cuenta/exportacion`);
    expect(llamadas[0]?.peticion.method).toBe("GET");
    expect(llamadas[0]?.peticion.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(PLAZO_EXPORTACION_MS).toBeGreaterThan(30_000);
  });

  it("si la sesión ya no vale, avisa (alCaducar) y lanza el error de la API", async () => {
    let caducada = false;
    const fetch: FetchApi = async () => respuesta(401, JSON.stringify({ error: { codigo: "caducada", mensaje: "Tu sesión ha caducado." } }));
    const api = crearClienteApi({ base: BASE, token: TOKEN, fetch, alCaducar: () => (caducada = true) });
    await expect(descargarExportacion(api, HOY)).rejects.toMatchObject({ codigo: "caducada" });
    expect(caducada).toBe(true);
  });
});
