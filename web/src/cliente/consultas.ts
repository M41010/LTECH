"use client";

/**
 * Datos de la API con TanStack Query: claves, formas de las respuestas (`docs/API.md`) y hooks. Las
 * entidades vienen del núcleo (`@/lib/tipos`); aquí solo se describen los envoltorios de cada respuesta.
 *
 * Claves: todo lo de un perfil cuelga de `["perfil", id]`, así que invalidar esa clave refresca a la vez
 * el detalle, las sesiones, los errores y las evaluaciones.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  Analisis,
  ErrorRegistrado,
  EstadoError,
  Evaluacion,
  Idioma,
  Mensaje,
  Modo,
  Perfil,
  Sesion,
  TipoSesion,
  Usuario,
} from "@/lib/tipos";
import { api } from "./api";

// ---- Respuestas ----

export interface RespuestaUsuario {
  usuario: Usuario;
}
export interface RespuestaEstadoRegistro {
  abierto: boolean;
}
export interface RespuestaIdiomas {
  idiomas: Idioma[];
}
export interface RespuestaPerfiles {
  perfiles: Perfil[];
}
export interface RespuestaPerfilCreado {
  perfil: Perfil;
  sesion: Sesion;
}
export interface DetallePerfil {
  perfil: Perfil;
  /** Como mucho 5, los activos más vistos. */
  erroresFrecuentes: ErrorRegistrado[];
  vocabularioPendiente: number;
  ultimaSesion: Sesion | null;
  sesionEnCurso: Sesion | null;
}
export interface RespuestaSesiones {
  sesiones: Sesion[];
}
export interface RespuestaErrores {
  errores: ErrorRegistrado[];
}
export interface RespuestaEvaluaciones {
  evaluaciones: Evaluacion[];
}
export interface RespuestaSesionCreada {
  sesion: Sesion;
  mensajes: Mensaje[];
}
export interface DetalleSesion {
  sesion: Sesion;
  mensajes: Mensaje[];
  analisis: Analisis | null;
  /**
   * No está en el contrato: la web lo usa si algún día la API lo manda. Mientras, la evaluación de una
   * sesión se saca de `finalizar` o de las evaluaciones del perfil (ver `evaluacionDeSesion`).
   */
  evaluacion?: Evaluacion | null;
}
export type RespuestaFinalizar =
  | { sesion: Sesion; analisis: Analisis; evaluacion?: undefined }
  | { sesion: Sesion; evaluacion: Evaluacion; analisis?: undefined };

// ---- Claves ----

export const claves = {
  yo: ["yo"] as const,
  estadoRegistro: ["estado-registro"] as const,
  idiomas: ["idiomas"] as const,
  perfiles: ["perfiles"] as const,
  perfil: (id: string) => ["perfil", id] as const,
  sesionesPerfil: (id: string) => ["perfil", id, "sesiones"] as const,
  erroresPerfil: (id: string, estado: EstadoError) => ["perfil", id, "errores", estado] as const,
  evaluacionesPerfil: (id: string) => ["perfil", id, "evaluaciones"] as const,
  sesion: (id: string) => ["sesion", id] as const,
  /** Resultado de `finalizar` en una evaluación, guardado para el resumen. */
  evaluacionDeSesion: (id: string) => ["sesion", id, "evaluacion"] as const,
};

const id = (valor: string) => encodeURIComponent(valor);

// ---- Consultas ----

export const useYo = () =>
  useQuery({ queryKey: claves.yo, queryFn: ({ signal }) => api.get<RespuestaUsuario>("/auth/yo", signal) });

export const useEstadoRegistro = () =>
  useQuery({
    queryKey: claves.estadoRegistro,
    queryFn: ({ signal }) => api.get<RespuestaEstadoRegistro>("/auth/estado-registro", signal),
  });

/** Los idiomas cambian al desplegar, no durante el uso: se piden una vez. */
export const useIdiomas = () =>
  useQuery({
    queryKey: claves.idiomas,
    queryFn: ({ signal }) => api.get<RespuestaIdiomas>("/idiomas", signal),
    staleTime: Infinity,
    select: (datos) => datos.idiomas,
  });

export const usePerfiles = () =>
  useQuery({
    queryKey: claves.perfiles,
    queryFn: ({ signal }) => api.get<RespuestaPerfiles>("/perfiles", signal),
    select: (datos) => datos.perfiles,
  });

export const opcionesDetallePerfil = (perfilId: string) => ({
  queryKey: claves.perfil(perfilId),
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<DetallePerfil>(`/perfiles/${id(perfilId)}`, signal),
});

export const useDetallePerfil = (perfilId: string | undefined) =>
  useQuery({
    ...opcionesDetallePerfil(perfilId ?? ""),
    enabled: Boolean(perfilId),
  });

export const opcionesErroresPerfil = (perfilId: string, estado: EstadoError) => ({
  queryKey: claves.erroresPerfil(perfilId, estado),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get<RespuestaErrores>(`/perfiles/${id(perfilId)}/errores?estado=${estado}`, signal),
  select: (datos: RespuestaErrores) => datos.errores,
});

export const useErroresPerfil = (perfilId: string | undefined, estado: EstadoError) =>
  useQuery({ ...opcionesErroresPerfil(perfilId ?? "", estado), enabled: Boolean(perfilId) });

export const useSesionesPerfil = (perfilId: string) =>
  useQuery({
    queryKey: claves.sesionesPerfil(perfilId),
    queryFn: ({ signal }) => api.get<RespuestaSesiones>(`/perfiles/${id(perfilId)}/sesiones`, signal),
    select: (datos) => datos.sesiones,
  });

export const useEvaluacionesPerfil = (perfilId: string | undefined) =>
  useQuery({
    queryKey: claves.evaluacionesPerfil(perfilId ?? ""),
    queryFn: ({ signal }) => api.get<RespuestaEvaluaciones>(`/perfiles/${id(perfilId ?? "")}/evaluaciones`, signal),
    select: (datos) => datos.evaluaciones,
    enabled: Boolean(perfilId),
  });

export const useSesion = (sesionId: string) =>
  useQuery({
    queryKey: claves.sesion(sesionId),
    queryFn: ({ signal }) => api.get<DetalleSesion>(`/sesiones/${id(sesionId)}`, signal),
  });

// ---- Cuenta ----

/**
 * Entrar o crear la cuenta empieza de cero: se borra lo que hubiera en caché (de otra cuenta o de antes
 * de caducar la sesión) y se guarda quién es.
 */
function alEntrar(cliente: QueryClient, { usuario }: RespuestaUsuario): void {
  cliente.removeQueries();
  cliente.setQueryData<RespuestaUsuario>(claves.yo, { usuario });
}

export function useEntrar() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: { correo: string; contrasena: string }) => api.post<RespuestaUsuario>("/auth/entrar", datos),
    onSuccess: (respuesta) => alEntrar(cliente, respuesta),
  });
}

export function useRegistrarse() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: { correo: string; nombre: string; contrasena: string }) =>
      api.post<RespuestaUsuario>("/auth/registro", datos),
    onSuccess: (respuesta) => alEntrar(cliente, respuesta),
  });
}

export function useSalir() {
  return useMutation({ mutationFn: () => api.post<void>("/auth/salir") });
}

// ---- Cambios ----

/** Tras crear, terminar o borrar sesiones, cambia el perfil (niveles, errores, última sesión) y el inicio. */
export function invalidarPerfil(cliente: QueryClient, perfilId: string): Promise<void> {
  return Promise.all([
    cliente.invalidateQueries({ queryKey: claves.perfiles }),
    cliente.invalidateQueries({ queryKey: claves.perfil(perfilId) }),
  ]).then(() => undefined);
}

export function useCrearPerfil() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: { idioma: string; modo?: Modo }) => api.post<RespuestaPerfilCreado>("/perfiles", datos),
    onSuccess: ({ perfil }) => invalidarPerfil(cliente, perfil.id),
  });
}

export function useAbrirSesion() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: { perfilId: string; tipo: Exclude<TipoSesion, "leccion"> }) =>
      api.post<RespuestaSesionCreada>("/sesiones", datos),
    onSuccess: ({ sesion, mensajes }) => {
      cliente.setQueryData<DetalleSesion>(claves.sesion(sesion.id), { sesion, mensajes, analisis: null });
      return invalidarPerfil(cliente, sesion.perfilId);
    },
  });
}

export function useFinalizarSesion(sesionId: string) {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<RespuestaFinalizar>(`/sesiones/${id(sesionId)}/finalizar`),
    onSuccess: (respuesta) => {
      const { sesion } = respuesta;
      cliente.setQueryData<DetalleSesion>(claves.sesion(sesionId), (anterior) => ({
        sesion,
        mensajes: anterior?.mensajes ?? [],
        analisis: respuesta.analisis ?? anterior?.analisis ?? null,
        evaluacion: respuesta.evaluacion ?? anterior?.evaluacion ?? null,
      }));
      if (respuesta.evaluacion) cliente.setQueryData(claves.evaluacionDeSesion(sesionId), respuesta.evaluacion);
      return invalidarPerfil(cliente, sesion.perfilId);
    },
  });
}

export function useBorrarSesion() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (sesion: Pick<Sesion, "id" | "perfilId">) => api.delete(`/sesiones/${id(sesion.id)}`),
    onSuccess: (_vacio, sesion) => {
      cliente.removeQueries({ queryKey: claves.sesion(sesion.id) });
      return invalidarPerfil(cliente, sesion.perfilId);
    },
  });
}
