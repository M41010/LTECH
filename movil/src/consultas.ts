/**
 * Datos de la API con TanStack Query. Todo lo de un perfil cuelga de `["perfil", id]` y todo lo de una sesión de
 * `["sesion", id]`: tras terminar una sesión o repasar se invalida el perfil.
 */
import type { PerfilConRacha, Racha } from "@nucleo/progreso";
import type { Analisis, Capacidades, ErrorRegistrado, Evaluacion, Idioma, Mensaje, Perfil, ResultadoLeccion, Sesion, TarjetaVocabulario, TipoSesion } from "@nucleo/tipos";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClienteApi } from "./logica/api";
import { zonaHoraria } from "./logica/inicio";
import { useApi } from "./sesion";

export type DetallePerfil = {
  perfil: Perfil;
  erroresFrecuentes: ErrorRegistrado[];
  vocabularioPendiente: number;
  ultimaSesion: Sesion | null;
  sesionEnCurso: Sesion | null;
  racha: Racha;
};

export type DetalleSesion = {
  sesion: Sesion;
  mensajes: Mensaje[];
  analisis: Analisis | null;
  evaluacion: Evaluacion | null;
  leccion: ResultadoLeccion | null;
};

/** `?zona=` con la zona del teléfono: la racha cuenta días locales. */
const conZona = (ruta: string): string => {
  const zona = zonaHoraria();
  return zona ? `${ruta}?zona=${encodeURIComponent(zona)}` : ruta;
};

export const claves = {
  perfiles: ["perfiles"] as const,
  idiomas: ["idiomas"] as const,
  perfil: (id: string) => ["perfil", id] as const,
  pendientes: (id: string) => ["perfil", id, "pendientes"] as const,
  sesion: (id: string) => ["sesion", id] as const,
  capacidades: ["capacidades"] as const,
};

export function usePerfiles() {
  const api = useApi();
  return useQuery({ queryKey: claves.perfiles, queryFn: ({ signal }) => api.get<{ perfiles: PerfilConRacha[] }>(conZona("/perfiles"), signal) });
}

export function useIdiomas() {
  const api = useApi();
  return useQuery({ queryKey: claves.idiomas, queryFn: ({ signal }) => api.get<{ idiomas: Idioma[] }>("/idiomas", signal), staleTime: 60 * 60_000 });
}

/** Opciones de la consulta del detalle de un perfil (para `useQuery` y `useQueries`, con la misma clave). */
export const opcionesDetallePerfil = (api: ClienteApi, id: string) => ({
  queryKey: claves.perfil(id),
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<DetallePerfil>(conZona(`/perfiles/${encodeURIComponent(id)}`), signal),
});

export function useDetallePerfil(id: string) {
  const api = useApi();
  return useQuery(opcionesDetallePerfil(api, id));
}

export function useTarjetasPendientes(perfilId: string) {
  const api = useApi();
  return useQuery({
    queryKey: claves.pendientes(perfilId),
    queryFn: ({ signal }) => api.get<{ tarjetas: TarjetaVocabulario[]; total: number }>(`/perfiles/${encodeURIComponent(perfilId)}/tarjetas/pendientes?limite=20`, signal),
    // La tanda en curso se copia al empezar; volver a pedirla en segundo plano no aporta nada.
    refetchOnWindowFocus: false,
  });
}

/**
 * Lo que ofrece la instalación (`GET /api/capacidades`): con `voz`, el chat enseña el micrófono y «Escuchar». Si la
 * consulta falla, se trata como sin voz: el chat sigue funcionando por escrito.
 */
export function useCapacidades() {
  const api = useApi();
  return useQuery({ queryKey: claves.capacidades, queryFn: ({ signal }) => api.get<Capacidades>("/capacidades", signal), staleTime: 60_000, retry: false });
}

export function useDetalleSesion(id: string) {
  const api = useApi();
  return useQuery({ queryKey: claves.sesion(id), queryFn: ({ signal }) => api.get<DetalleSesion>(`/sesiones/${encodeURIComponent(id)}`, signal) });
}

/** Tras abrir, terminar o repasar: lo del perfil (y la lista, por la racha) vuelve a pedirse. */
export function invalidarPerfil(consultas: QueryClient, perfilId: string): void {
  void consultas.invalidateQueries({ queryKey: ["perfil", perfilId] });
  void consultas.invalidateQueries({ queryKey: claves.perfiles });
}

/** Abre la sesión de hoy (o devuelve la que ya estaba en curso). Generar una lección tarda: sin plazo corto. */
export function useAbrirSesion() {
  const api = useApi();
  const consultas = useQueryClient();
  return useMutation({
    mutationFn: (datos: { perfilId: string; tipo: TipoSesion }) =>
      api.post<{ sesion: Sesion; mensajes: Mensaje[] }>("/sesiones", datos, { plazoMs: 180_000 }),
    onSuccess: ({ sesion }) => invalidarPerfil(consultas, sesion.perfilId),
  });
}

/** «Recordármelo en una semana» (ADR 0015): la reevaluación deja de ser la sesión de hoy durante 7 días. */
export function usePosponerReevaluacion(perfilId: string) {
  const api = useApi();
  const consultas = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ perfil: Perfil }>(`/perfiles/${encodeURIComponent(perfilId)}/reevaluacion/posponer`),
    onSuccess: () => invalidarPerfil(consultas, perfilId),
  });
}

/** Termina la sesión y espera el análisis (lo que tarde la IA). */
export function useFinalizarSesion(sesionId: string) {
  const api = useApi();
  const consultas = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<Partial<DetalleSesion> & { sesion: Sesion }>(`/sesiones/${encodeURIComponent(sesionId)}/finalizar`, undefined, { plazoMs: 300_000 }),
    onSuccess: ({ sesion }) => {
      invalidarPerfil(consultas, sesion.perfilId);
      void consultas.invalidateQueries({ queryKey: claves.sesion(sesionId) });
    },
  });
}
