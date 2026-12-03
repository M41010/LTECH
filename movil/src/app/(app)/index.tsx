import type { PerfilConRacha } from "@nucleo/progreso";
import type { Idioma } from "@nucleo/tipos";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { tituloAvisoReevaluacion } from "@nucleo/reevaluacion";
import { ArrowRight, BellRing, BookOpen, ClipboardCheck, Flame, Layers, MessageCircle, UserRound } from "lucide-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import {
  type DetallePerfil,
  opcionesDetallePerfil,
  useAbrirSesion,
  useDetallePerfil,
  useIdiomas,
  usePerfiles,
  usePosponerReevaluacion,
} from "@/consultas";
import { mensajeDeError } from "@/logica/api";
import {
  type AccionAbrir,
  accionSesionDeHoy,
  nombreIdioma,
  otraSesionDeHoy,
  saludo,
  textoPendientes,
  textoRacha,
  tocaReevaluacion,
} from "@/logica/inicio";
import { tareaMasReciente } from "@/logica/recordatorio";
import { actualizarRecordatorio } from "@/recordatorio";
import { useApi, useSesion } from "@/sesion";
import { esp, letra, tam, useTema } from "@/tema";
import { Aviso, Boton, Cargando, Etiqueta, ErrorCarga, Pantalla, Resalte, Tarjeta, Texto, Titulo } from "@/ui/basicos";

const ICONOS = { evaluacion: ClipboardCheck, leccion: BookOpen, conversacion: MessageCircle } as const;
const formatoHoy = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });

/** «Sesión de hoy» y la otra opción, para un idioma. Abrir una lección tarda (la genera la IA). */
function SesionDeHoy({ detalle }: { detalle: DetallePerfil }) {
  const { color } = useTema();
  const abrir = useAbrirSesion();
  const posponer = usePosponerReevaluacion(detalle.perfil.id);
  const accion = accionSesionDeHoy(detalle.perfil, detalle.sesionEnCurso);
  const otra = otraSesionDeHoy(detalle.perfil, detalle.sesionEnCurso);
  const Icono = ICONOS[accion.tipoSesion];

  const abrirSesion = (a: AccionAbrir) =>
    abrir.mutate({ perfilId: detalle.perfil.id, tipo: a.tipoSesion }, { onSuccess: ({ sesion }) => router.push(`/sesion/${sesion.id}`) });
  const pidiendo = abrir.isPending ? abrir.variables.tipo : null;
  const textoCargando = (tipo: string) => (tipo === "leccion" ? "Preparando la lección…" : "Preparando la sesión…");
  const reevaluar = !detalle.sesionEnCurso && tocaReevaluacion(detalle.perfil);
  const { fechaUltimaEvaluacion } = detalle.perfil;

  return (
    <View style={{ gap: esp.s }}>
      {reevaluar ? (
        <Resalte titulo={fechaUltimaEvaluacion ? tituloAvisoReevaluacion(new Date(fechaUltimaEvaluacion), new Date()) : "¿Vemos cuánto has avanzado?"}>
          Una conversación corta con el tutor, como la primera evaluación. Al terminar verás qué ha subido y qué sigue igual.
        </Resalte>
      ) : null}
      {accion.tipo === "abrir" && accion.tipoSesion !== "evaluacion" ? <Etiqueta>Sesión de hoy</Etiqueta> : null}
      <Boton
        grande
        alPulsar={() => (accion.tipo === "continuar" ? router.push(`/sesion/${accion.sesionId}`) : abrirSesion(accion))}
        cargando={pidiendo === accion.tipoSesion}
        textoCargando={textoCargando(accion.tipoSesion)}
        desactivado={abrir.isPending}
        icono={<Icono color={color.sobreAcento} size={22} />}
        pista={accion.descripcion}
      >
        {accion.etiqueta}
      </Boton>
      {reevaluar ? (
        <Boton
          variante="secundario"
          alPulsar={() => posponer.mutate()}
          cargando={posponer.isPending}
          textoCargando="Guardando…"
          desactivado={abrir.isPending}
          icono={<BellRing color={color.tinta} size={20} />}
        >
          Recordármelo en una semana
        </Boton>
      ) : (
        <Texto suave tamano={tam.etiqueta}>
          {accion.descripcion}
        </Texto>
      )}
      {otra ? (
        <Boton
          variante="sutil"
          alPulsar={() => abrirSesion(otra)}
          cargando={pidiendo === otra.tipoSesion}
          textoCargando={textoCargando(otra.tipoSesion)}
          desactivado={abrir.isPending}
          icono={<ArrowRight color={color.acentoTinta} size={18} />}
        >
          {otra.tipoSesion === "leccion" ? `O haz la lección${detalle.perfil.unidadActual ? `: ${detalle.perfil.unidadActual.titulo}` : ""}` : "O haz una conversación libre"}
        </Boton>
      ) : null}
      {abrir.isError ? <Aviso tipo="error">{mensajeDeError(abrir.error)}</Aviso> : null}
      {posponer.isError ? <Aviso tipo="error">{mensajeDeError(posponer.error)}</Aviso> : null}
    </View>
  );
}

function TarjetaIdioma({ perfil, idiomas }: { perfil: PerfilConRacha; idiomas: Idioma[] | undefined }) {
  const { color } = useTema();
  const detalle = useDetallePerfil(perfil.id);
  const nombre = nombreIdioma(perfil.idioma, idiomas);
  const pendientes = detalle.data?.vocabularioPendiente ?? 0;
  const tarea = detalle.data?.ultimaSesion?.tareaManana;

  return (
    <Tarjeta>
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: esp.m }}>
        <Titulo nivel={2}>{nombre}</Titulo>
        <View accessible accessibilityLabel={perfil.nivelGlobal ? `Nivel ${perfil.nivelGlobal}` : "Nivel sin evaluar"}>
          <Texto estilo={{ fontFamily: letra.tituloFuerte, fontSize: tam.cifra, lineHeight: tam.cifra + 4, color: color.acentoTinta }}>
            {perfil.nivelGlobal ?? "—"}
          </Texto>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s }}>
        <Flame size={18} color={perfil.racha.actual ? color.acento : color.tintaSuave} />
        <Texto suave>{textoRacha(perfil.racha)}</Texto>
      </View>

      {detalle.isPending ? (
        <Cargando texto="Cargando lo de hoy…" />
      ) : detalle.isError ? (
        <ErrorCarga titulo={`No se ha podido cargar ${nombre}`} mensaje={mensajeDeError(detalle.error)} reintentar={() => detalle.refetch()} />
      ) : (
        <>
          <SesionDeHoy detalle={detalle.data} />
          {tarea && !detalle.data.sesionEnCurso ? <Resalte titulo="Tarea de tu última sesión">{tarea}</Resalte> : null}
          <Boton
            variante="secundario"
            alPulsar={() => router.push(`/repaso/${perfil.id}`)}
            desactivado={pendientes === 0}
            icono={<Layers color={color.tinta} size={20} />}
            etiqueta={pendientes > 0 ? `Repasar vocabulario: ${textoPendientes(pendientes)}` : textoPendientes(0)}
          >
            {pendientes > 0 ? `Repasar · ${textoPendientes(pendientes)}` : textoPendientes(0)}
          </Boton>
        </>
      )}
    </Tarjeta>
  );
}

/**
 * Mantiene el texto del recordatorio al día con la tarea más reciente de todos los idiomas. Lee los detalles de la
 * caché (los mismos que pinta cada tarjeta), sin pedir nada nuevo.
 */
function useSincronizarRecordatorio(perfiles: PerfilConRacha[] | undefined) {
  const api = useApi();
  // Las mismas consultas (misma clave) que las tarjetas: no se pide nada dos veces.
  const ultimas = useQueries({
    queries: (perfiles ?? []).map((p) => opcionesDetallePerfil(api, p.id)),
    combine: (resultados) => (resultados.every((r) => r.data !== undefined) ? resultados.map((r) => r.data?.ultimaSesion ?? null) : null),
  });
  const tarea = perfiles && ultimas ? tareaMasReciente(ultimas) : undefined;
  // Solo se reprograma cuando cambia la tarea, no en cada pintado.
  const huella = tarea === undefined ? null : JSON.stringify(tarea);
  useEffect(() => {
    if (huella === null) return;
    const leida = JSON.parse(huella) as { tarea: string; fecha: string } | null;
    void actualizarRecordatorio(leida ? { tarea: leida.tarea, fecha: new Date(leida.fecha) } : null);
  }, [huella]);
}

export default function Inicio() {
  const { usuario } = useSesion();
  const { color } = useTema();
  const perfiles = usePerfiles();
  const idiomas = useIdiomas();
  useSincronizarRecordatorio(perfiles.data?.perfiles);
  const ahora = new Date();
  const fecha = formatoHoy.format(ahora);

  return (
    <Pantalla bordes={["top"]} alActualizar={() => void perfiles.refetch()} actualizando={perfiles.isRefetching}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: esp.m }}>
        <View style={{ gap: esp.xs, flex: 1 }}>
          <Texto suave>{fecha.charAt(0).toUpperCase() + fecha.slice(1)}</Texto>
          <Titulo>
            {saludo(ahora.getHours())}
            {usuario ? `, ${usuario.nombre}` : ""}.
          </Titulo>
        </View>
        <Boton
          variante="secundario"
          etiqueta="Tu cuenta"
          pista="Contraseña, descargar tus datos, salir o borrar la cuenta"
          alPulsar={() => router.push("/cuenta")}
          icono={<UserRound color={color.tinta} size={22} />}
          estilo={{ minWidth: 48, paddingHorizontal: esp.m }}
        />
      </View>

      {perfiles.isPending ? (
        <Cargando texto="Cargando tus idiomas…" />
      ) : perfiles.isError ? (
        <ErrorCarga titulo="No se han podido cargar tus idiomas" mensaje={mensajeDeError(perfiles.error)} reintentar={() => perfiles.refetch()} />
      ) : perfiles.data.perfiles.length === 0 ? (
        <Aviso>Todavía no estudias ningún idioma. Añade el primero desde la web de LTECH y vuelve aquí: aparecerá al actualizar.</Aviso>
      ) : (
        perfiles.data.perfiles.map((perfil) => <TarjetaIdioma key={perfil.id} perfil={perfil} idiomas={idiomas.data?.idiomas} />)
      )}
    </Pantalla>
  );
}
