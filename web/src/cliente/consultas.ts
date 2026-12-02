"use client";

/**
 * Datos de la API con TanStack Query: claves, formas de las respuestas (`docs/API.md`) y hooks. Las
 * entidades vienen del núcleo (`@/lib/tipos`); aquí solo se describen los envoltorios de cada respuesta.
 *
 * Claves: todo lo de un perfil cuelga de `["perfil", id]`, así que invalidar esa clave refresca a la vez
 * el detalle, las sesiones, los errores, las evaluaciones y las tarjetas de vocabulario.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Nota } from "@/lib/fsrs";
import type { Dia, PerfilConRacha, Progreso, Racha } from "@/lib/progreso";
import type {
  Analisis,
  Capacidades,
  CuentaAdmin,
  ErrorRegistrado,
  EstadoError,
  Evaluacion,
  Idioma,
  Invitacion,
  Mensaje,
  Modo,
  Perfil,
  ResultadoLeccion,
  Sesion,
  TarjetaVocabulario,
  TipoSesion,
  UnidadCurriculo,
  Usuario,
} from "@/lib/tipos";
import { api, peticion } from "./api";
import { zonaDelNavegador } from "./progreso";

// ---- Respuestas ----

export interface RespuestaUsuario {
  usuario: Usuario;
}
export interface RespuestaEstadoRegistro {
  /** Cualquiera puede crear cuenta sin nada más (REGISTRO_ABIERTO=1, o la primera cuenta sin código). */
  abierto: boolean;
  /** Aún no hay ninguna cuenta: la que se cree será la del admin. */
  primeraCuenta: boolean;
  /** La primera cuenta necesita el código TOKEN_PRIMERA_CUENTA. */
  pideToken: boolean;
}
export interface RespuestaComprobarInvitacion {
  invitacion: { correo: string | null; caducaEn: string };
}
export interface RespuestaInvitaciones {
  invitaciones: Invitacion[];
}
export interface RespuestaInvitacionCreada {
  invitacion: Invitacion;
  /** Solo se ve ahora: la API guarda su hash. */
  token: string;
}
export interface RespuestaCuentas {
  usuarios: CuentaAdmin[];
}
export interface RespuestaIdiomas {
  idiomas: Idioma[];
}
export interface RespuestaPerfiles {
  /** Con la racha de días en la zona del navegador. */
  perfiles: PerfilConRacha[];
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
  /** Días seguidos con sesión, en la zona del navegador. */
  racha: Racha;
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
  /** En una lección analizada, si se cumplieron los objetivos y qué unidad viene. */
  leccion?: ResultadoLeccion | null;
  /**
   * No está en el contrato: la web lo usa si algún día la API lo manda. Mientras, la evaluación de una
   * sesión se saca de `finalizar` o de las evaluaciones del perfil (ver `evaluacionDeSesion`).
   */
  evaluacion?: Evaluacion | null;
}
export interface RespuestaPendientes {
  /** Las que vencen ya, las más atrasadas primero (como mucho, el límite pedido). */
  tarjetas: TarjetaVocabulario[];
  /** Todas las que vencen ya. */
  total: number;
}
export interface RespuestaTarjetas {
  tarjetas: TarjetaVocabulario[];
  total: number;
  pagina: number;
  porPagina: number;
}
export interface RespuestaRepaso {
  tarjeta: TarjetaVocabulario;
  proximoRepaso: string;
  intervaloDias: number;
}
export type RespuestaFinalizar =
  | { sesion: Sesion; analisis: Analisis; leccion?: ResultadoLeccion; evaluacion?: undefined }
  | { sesion: Sesion; evaluacion: Evaluacion; analisis?: undefined; leccion?: undefined };
export interface RespuestaCurriculo {
  unidadActualId: string | null;
  /** Todas las del idioma, en el orden del currículo. */
  unidades: UnidadCurriculo[];
}
/** Respuesta de `PUT …/unidad-actual` y de `POST …/reevaluacion/posponer`: el perfil al día. */
export interface RespuestaUnidadActual {
  perfil: Perfil;
}

// ---- Claves ----

export const claves = {
  yo: ["yo"] as const,
  estadoRegistro: ["estado-registro"] as const,
  invitacion: (token: string) => ["invitacion", token] as const,
  invitaciones: ["admin", "invitaciones"] as const,
  cuentas: ["admin", "usuarios"] as const,
  idiomas: ["idiomas"] as const,
  capacidades: ["capacidades"] as const,
  perfiles: ["perfiles"] as const,
  perfil: (id: string) => ["perfil", id] as const,
  sesionesPerfil: (id: string) => ["perfil", id, "sesiones"] as const,
  erroresPerfil: (id: string, estado: EstadoError) => ["perfil", id, "errores", estado] as const,
  evaluacionesPerfil: (id: string) => ["perfil", id, "evaluaciones"] as const,
  curriculoPerfil: (id: string) => ["perfil", id, "curriculo"] as const,
  tarjetasPerfil: (id: string) => ["perfil", id, "tarjetas"] as const,
  progresoPerfil: (id: string, desde: Dia | null) => ["perfil", id, "progreso", desde] as const,
  tarjetasPendientes: (id: string) => ["perfil", id, "tarjetas", "pendientes"] as const,
  listaTarjetas: (id: string, busqueda: string, pagina: number) => ["perfil", id, "tarjetas", "lista", busqueda, pagina] as const,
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

/**
 * Lo que ofrece la instalación (`GET /api/capacidades`): con `voz`, el chat enseña el micrófono y «Escuchar». Si la
 * consulta falla, se trata como sin voz: el chat sigue funcionando por escrito.
 */
export const useCapacidades = () =>
  useQuery({
    queryKey: claves.capacidades,
    queryFn: ({ signal }) => api.get<Capacidades>("/capacidades", signal),
    staleTime: 60_000,
    retry: false,
  });

export const usePerfiles = () =>
  useQuery({
    queryKey: claves.perfiles,
    queryFn: ({ signal }) => api.get<RespuestaPerfiles>(`/perfiles?zona=${encodeURIComponent(zonaDelNavegador())}`, signal),
    select: (datos) => datos.perfiles,
  });

export const opcionesDetallePerfil = (perfilId: string) => ({
  queryKey: claves.perfil(perfilId),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get<DetallePerfil>(`/perfiles/${id(perfilId)}?zona=${encodeURIComponent(zonaDelNavegador())}`, signal),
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

export const useCurriculo = (perfilId: string) =>
  useQuery({
    queryKey: claves.curriculoPerfil(perfilId),
    queryFn: ({ signal }) => api.get<RespuestaCurriculo>(`/perfiles/${id(perfilId)}/curriculo`, signal),
  });

export const useSesion = (sesionId: string) =>
  useQuery({
    queryKey: claves.sesion(sesionId),
    queryFn: ({ signal }) => api.get<DetalleSesion>(`/sesiones/${id(sesionId)}`, signal),
  });

/**
 * El panel de progreso, en la zona del navegador. Al cambiar de periodo, el anterior se queda (atenuado) hasta que
 * llega el nuevo: sin saltos ni huecos.
 */
export const useProgreso = (perfilId: string, desde: Dia | null) =>
  useQuery({
    queryKey: claves.progresoPerfil(perfilId, desde),
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ zona: zonaDelNavegador() });
      if (desde) query.set("desde", desde);
      return api.get<Progreso>(`/perfiles/${id(perfilId)}/progreso?${query.toString()}`, signal);
    },
    placeholderData: keepPreviousData,
  });

/** Cuántas tarjetas trae cada tanda de repaso. */
export const TARJETAS_POR_TANDA = 20;
/** Tarjetas por página en la lista del vocabulario. */
export const TARJETAS_POR_PAGINA = 50;

/**
 * Las tarjetas que tocan ahora. La pantalla de repaso copia la tanda al empezar: aunque esta consulta se
 * vuelva a pedir, la tanda en curso no cambia.
 */
export const useTarjetasPendientes = (perfilId: string) =>
  useQuery({
    queryKey: claves.tarjetasPendientes(perfilId),
    queryFn: ({ signal }) =>
      api.get<RespuestaPendientes>(`/perfiles/${id(perfilId)}/tarjetas/pendientes?limite=${TARJETAS_POR_TANDA}`, signal),
    staleTime: 0,
  });

export const useTarjetas = (perfilId: string, busqueda: string, pagina: number) =>
  useQuery({
    queryKey: claves.listaTarjetas(perfilId, busqueda, pagina),
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ pagina: String(pagina), porPagina: String(TARJETAS_POR_PAGINA) });
      if (busqueda) query.set("busqueda", busqueda);
      return api.get<RespuestaTarjetas>(`/perfiles/${id(perfilId)}/tarjetas?${query.toString()}`, signal);
    },
    // Al escribir en la búsqueda o cambiar de página, la lista anterior se queda hasta que llega la nueva.
    placeholderData: keepPreviousData,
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

export interface DatosRegistro {
  correo: string;
  nombre: string;
  contrasena: string;
  /** El token del enlace de invitación. */
  invitacion?: string;
  /** TOKEN_PRIMERA_CUENTA, si la primera cuenta lo pide. */
  tokenPrimeraCuenta?: string;
}

export function useRegistrarse() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: DatosRegistro) => api.post<RespuestaUsuario>("/auth/registro", datos),
    onSuccess: (respuesta) => alEntrar(cliente, respuesta),
  });
}

/** Si la invitación del enlace se puede usar (y para qué correo). Un POST: el token no va en ninguna URL de la API. */
export const useComprobarInvitacion = (token: string | null) =>
  useQuery({
    queryKey: claves.invitacion(token ?? ""),
    queryFn: ({ signal }) => api.post<RespuestaComprobarInvitacion>("/auth/invitacion", { invitacion: token }, signal),
    enabled: token !== null,
    staleTime: Infinity,
  });

// ---- Cuenta propia (ADR 0016) ----

/** Ruta de la descarga de «Exportar mis datos»: un enlace normal (GET con la cookie), sin pasar por JavaScript. */
export const RUTA_EXPORTACION = "/api/cuenta/exportacion";

export function useCambiarNombre() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (nombre: string) => api.patch<RespuestaUsuario>("/cuenta", { nombre }),
    onSuccess: (respuesta) => cliente.setQueryData<RespuestaUsuario>(claves.yo, respuesta),
  });
}

export const useCambiarContrasena = () =>
  useMutation({
    mutationFn: (datos: { actual: string; nueva: string }) => api.put<{ sesionesCerradas: number }>("/cuenta/contrasena", datos),
  });

export function useBorrarCuenta() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (contrasena: string) => peticion<void>("/cuenta", { metodo: "DELETE", cuerpo: { contrasena } }),
    // Nada de la cuenta borrada se queda en la caché de la pestaña.
    onSuccess: () => cliente.clear(),
  });
}

// ---- Administración (ADR 0016) ----

export const useInvitaciones = () =>
  useQuery({ queryKey: claves.invitaciones, queryFn: ({ signal }) => api.get<RespuestaInvitaciones>("/admin/invitaciones", signal) });

export const useCuentas = () =>
  useQuery({ queryKey: claves.cuentas, queryFn: ({ signal }) => api.get<RespuestaCuentas>("/admin/usuarios", signal) });

export function useCrearInvitacion() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (datos: { correo: string | null; dias: number }) => api.post<RespuestaInvitacionCreada>("/admin/invitaciones", datos),
    onSuccess: () => cliente.invalidateQueries({ queryKey: claves.invitaciones }),
  });
}

export function useRevocarInvitacion() {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/admin/invitaciones/${encodeURIComponent(id)}`),
    onSettled: () => cliente.invalidateQueries({ queryKey: claves.invitaciones }),
  });
}

export function useSalir() {
  return useMutation({ mutationFn: () => api.post<void>("/auth/salir") });
}

/** Cierra la sesión en todos los dispositivos (también en este). */
export function useSalirDeTodo() {
  return useMutation({ mutationFn: () => api.post<void>("/auth/salir-de-todo") });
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
    mutationFn: (datos: { perfilId: string; tipo: TipoSesion }) => api.post<RespuestaSesionCreada>("/sesiones", datos),
    onSuccess: ({ sesion, mensajes }) => {
      cliente.setQueryData<DetalleSesion>(claves.sesion(sesion.id), { sesion, mensajes, analisis: null });
      return invalidarPerfil(cliente, sesion.perfilId);
    },
  });
}

/** Elegir a mano la unidad actual: cambian el perfil (unidad y sesión de hoy), el inicio y el currículo. */
export function useElegirUnidad(perfilId: string) {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (unidadId: string) => api.put<RespuestaUnidadActual>(`/perfiles/${id(perfilId)}/unidad-actual`, { unidadId }),
    onSuccess: () => invalidarPerfil(cliente, perfilId),
  });
}

/** «Recordármelo en una semana» (ADR 0015): cambian el perfil (la sesión de hoy) y el inicio. */
export function usePosponerReevaluacion(perfilId: string) {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<RespuestaUnidadActual>(`/perfiles/${id(perfilId)}/reevaluacion/posponer`),
    onSuccess: () => invalidarPerfil(cliente, perfilId),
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
        leccion: respuesta.leccion ?? anterior?.leccion ?? null,
      }));
      if (respuesta.evaluacion) cliente.setQueryData(claves.evaluacionDeSesion(sesionId), respuesta.evaluacion);
      return invalidarPerfil(cliente, sesion.perfilId);
    },
  });
}

/**
 * Tras repasar o borrar tarjetas cambian el número de pendientes del perfil y la lista. Se marcan como
 * desfasadas sin pedirlas ya (`refetchType: "none"`): se vuelven a pedir al volver a la pantalla que las usa.
 */
function invalidarTarjetas(cliente: QueryClient, perfilId: string): Promise<void> {
  return Promise.all([
    cliente.invalidateQueries({ queryKey: claves.perfil(perfilId), exact: true, refetchType: "none" }),
    cliente.invalidateQueries({ queryKey: claves.tarjetasPerfil(perfilId), refetchType: "none" }),
  ]).then(() => undefined);
}

/** Repasar una tarjeta. `venceVisto` hace que un reintento de un repaso ya guardado no cuente dos veces. */
export function useRepasarTarjeta(perfilId: string) {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: ({ tarjeta, nota }: { tarjeta: TarjetaVocabulario; nota: Nota }) =>
      api.post<RespuestaRepaso>(`/tarjetas/${id(tarjeta.id)}/repaso`, { nota, venceVisto: tarjeta.vence }),
    onSettled: () => invalidarTarjetas(cliente, perfilId),
  });
}

export function useBorrarTarjeta(perfilId: string) {
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (tarjeta: Pick<TarjetaVocabulario, "id">) => api.delete(`/tarjetas/${id(tarjeta.id)}`),
    // La lista y el número de pendientes que se ven se vuelven a pedir ya; el resto, cuando se abra.
    onSuccess: () =>
      Promise.all([
        invalidarTarjetas(cliente, perfilId),
        cliente.invalidateQueries({ queryKey: claves.perfil(perfilId), exact: true }),
        cliente.invalidateQueries({ queryKey: [...claves.tarjetasPerfil(perfilId), "lista"] }),
      ]),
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
