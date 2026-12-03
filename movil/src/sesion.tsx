/**
 * La sesión de la app: el servidor, el token (en el almacén cifrado) y quién eres. Da a toda la app el cliente de la
 * API ya configurado con `Authorization: Bearer` (ADR 0014). Si la API dice que la sesión ya no vale, se olvida y se
 * vuelve a «Entrar» con el motivo.
 */
import type { Usuario } from "@nucleo/tipos";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { CLAVES, guardar, leer } from "./almacen";
import { fetchApi, SERVIDOR_POR_DEFECTO } from "./config";
import { borrarExportaciones } from "./exportar";
import { type ClienteApi, crearClienteApi, type ErrorApi } from "./logica/api";
import { cuerpoRegistro, type DatosRegistro } from "./logica/cuenta";
import { actualizarRecordatorio } from "./recordatorio";
import { borrarAudiosTemporales } from "./voz";

type SesionGuardada = { token: string; usuario: Usuario; servidor: string };

type Estado = {
  /** Dirección de la web de LTECH; `null` si todavía no se ha configurado. */
  servidor: string | null;
  usuario: Usuario | null;
  /** Mientras se lee lo guardado, para no enseñar «Entrar» un instante. */
  cargando: boolean;
  /** Por qué se cerró la sesión sin que la cerrara la persona (caducada, inactividad). */
  aviso: string | null;
  /** Cliente de la API con el token de la sesión (sin token si no hay). */
  api: ClienteApi | null;
  entrar: (correo: string, contrasena: string) => Promise<void>;
  /** Crea la cuenta (con invitación si hace falta, ADR 0016 y 0017) y entra con ella. */
  registrar: (datos: DatosRegistro) => Promise<void>;
  /** Borra la cuenta en el servidor y, si sale bien, la olvida aquí y vuelve a «Entrar». */
  borrarCuenta: (contrasena: string) => Promise<void>;
  salir: () => Promise<void>;
  salirDeTodo: () => Promise<void>;
  cambiarServidor: (url: string) => Promise<void>;
};

const Contexto = createContext<Estado | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [servidor, setServidor] = useState<string | null>(SERVIDOR_POR_DEFECTO);
  const [sesion, setSesion] = useState<SesionGuardada | null>(null);
  const [cargando, setCargando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const consultas = useQueryClient();

  useEffect(() => {
    // Al arrancar: fuera lo que un cierre inesperado haya dejado en la caché (audios, grabaciones y exportaciones).
    borrarExportaciones();
    borrarAudiosTemporales();
    Promise.all([leer(CLAVES.servidor), leer(CLAVES.sesion)])
      .then(([guardado, sesionGuardada]) => {
        const elegido = guardado ?? SERVIDOR_POR_DEFECTO;
        setServidor(elegido);
        const leida = sesionGuardada ? (JSON.parse(sesionGuardada) as SesionGuardada) : null;
        // Un token solo vale para el servidor que lo dio.
        setSesion(leida && leida.servidor === elegido && typeof leida.token === "string" ? leida : null);
      })
      .catch(() => setSesion(null))
      .finally(() => setCargando(false));
  }, []);

  const olvidar = useCallback(
    async (motivo: string | null) => {
      setAviso(motivo);
      setSesion(null);
      consultas.clear();
      await guardar(CLAVES.sesion, null);
      // La tarea es tuya: fuera del recordatorio al cerrar la sesión. Y fuera la copia de tus datos, si quedaba.
      await actualizarRecordatorio(null);
      borrarExportaciones();
      borrarAudiosTemporales();
    },
    [consultas],
  );

  const api = useMemo(
    () =>
      servidor
        ? crearClienteApi({ base: servidor, token: sesion?.token, fetch: fetchApi, alCaducar: (error: ErrorApi) => void olvidar(error.mensaje) })
        : null,
    [servidor, sesion?.token, olvidar],
  );

  /** Pide un token sin sesión (entrar o crear la cuenta) y lo guarda. */
  const abrirSesion = useCallback(
    async (ruta: string, cuerpo: unknown) => {
      if (!servidor) throw new Error("Falta la dirección del servidor. Escríbela en «Cambiar», debajo.");
      const anonimo = crearClienteApi({ base: servidor, fetch: fetchApi });
      const r = await anonimo.post<{ usuario: Usuario; token: string }>(ruta, cuerpo);
      const nueva: SesionGuardada = { token: r.token, usuario: r.usuario, servidor };
      await guardar(CLAVES.sesion, JSON.stringify(nueva));
      setAviso(null);
      setSesion(nueva);
    },
    [servidor],
  );

  const entrar = useCallback(
    (correo: string, contrasena: string) => abrirSesion("/auth/entrar", { correo: correo.trim(), contrasena, cliente: "movil" }),
    [abrirSesion],
  );

  const registrar = useCallback((datos: DatosRegistro) => abrirSesion("/auth/registro", cuerpoRegistro(datos)), [abrirSesion]);

  const borrarCuenta = useCallback(
    async (contrasena: string) => {
      // Primero en el servidor: si falla (contraseña incorrecta, último admin…), la cuenta sigue aquí.
      if (!api) throw new Error("Falta la dirección del servidor.");
      await api.pedir("/cuenta", { metodo: "DELETE", cuerpo: { contrasena } });
      await olvidar("Tu cuenta y todos tus datos se han borrado de LTECH.");
    },
    [api, olvidar],
  );

  const salir = useCallback(async () => {
    const cliente = api;
    await olvidar(null);
    // También en el servidor; sin conexión, caducará sola.
    cliente?.post("/auth/salir").catch(() => undefined);
  }, [api, olvidar]);

  const salirDeTodo = useCallback(async () => {
    // Primero en el servidor: si falla, la persona tiene que saberlo (sus otras sesiones seguirían abiertas).
    await api?.post("/auth/salir-de-todo");
    await olvidar(null);
  }, [api, olvidar]);

  const cambiarServidor = useCallback(
    async (url: string) => {
      await guardar(CLAVES.servidor, url);
      if (sesion && sesion.servidor !== url) await olvidar(null);
      setServidor(url);
    },
    [sesion, olvidar],
  );

  const valor = useMemo<Estado>(
    () => ({ servidor, usuario: sesion?.usuario ?? null, cargando, aviso, api, entrar, registrar, borrarCuenta, salir, salirDeTodo, cambiarServidor }),
    [servidor, sesion, cargando, aviso, api, entrar, registrar, borrarCuenta, salir, salirDeTodo, cambiarServidor],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useSesion(): Estado {
  const estado = useContext(Contexto);
  if (!estado) throw new Error("useSesion fuera de ProveedorSesion");
  return estado;
}

/**
 * El cliente de la API de una pantalla con sesión. Al cerrar la sesión, la pantalla puede pintarse una última vez
 * antes de desaparecer: entonces el cliente no tiene token y la API respondería 401, sin romper nada.
 */
export function useApi(): ClienteApi {
  const { api, servidor } = useSesion();
  return api ?? crearClienteApi({ base: servidor ?? "", fetch: fetchApi });
}
