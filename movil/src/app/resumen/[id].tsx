import { NOMBRES_DESTREZA } from "@nucleo/mcer";
import { DESTREZAS } from "@nucleo/tipos";
import { router, useLocalSearchParams } from "expo-router";
import { CheckCircle2, CircleAlert } from "lucide-react-native";
import { View } from "react-native";
import { useDetalleSesion, useFinalizarSesion } from "@/consultas";
import { mensajeDeError } from "@/logica/api";
import { filasComparacion, NOMBRES_TIPO_SESION, plural } from "@/logica/inicio";
import { actualizarRecordatorio } from "@/recordatorio";
import { esp, letra, tam, useTema } from "@/tema";
import { Aviso, Boton, Cargando, ErrorCarga, Pantalla, Resalte, Tarjeta, Texto, Titulo } from "@/ui/basicos";
import { Enfasis } from "@/ui/TextoRico";

/**
 * Lo que salió de una sesión: resumen, tarea para mañana, errores (lo que dijiste → la corrección), expresiones
 * nuevas (ya son tarjetas de repaso) y, según el tipo, el veredicto de la lección o los niveles de la evaluación (en
 * una reevaluación, antes qué ha cambiado: antes → ahora por destreza y el comentario; ADR 0015).
 */
export default function Resumen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const sesionId = String(id);
  const { color } = useTema();
  const detalle = useDetalleSesion(sesionId);
  const reintentar = useFinalizarSesion(sesionId);

  if (detalle.isPending) return <Cargando texto="Cargando el resumen…" />;
  if (detalle.isError) {
    return (
      <Pantalla>
        <ErrorCarga titulo="No se ha podido cargar el resumen" mensaje={mensajeDeError(detalle.error)} reintentar={() => detalle.refetch()} />
      </Pantalla>
    );
  }

  const { sesion, analisis, evaluacion, leccion } = detalle.data;
  const volver = <Boton grande alPulsar={() => (router.canDismiss() ? router.dismissAll() : router.replace("/"))}>Volver al inicio</Boton>;

  // Terminada pero sin análisis (la IA falló): se puede volver a pedir sin perder nada.
  if (!analisis && !evaluacion) {
    return (
      <Pantalla>
        <Titulo>{NOMBRES_TIPO_SESION[sesion.tipo]}</Titulo>
        {sesion.estado === "en_curso" ? (
          <Aviso>Esta sesión sigue abierta.</Aviso>
        ) : (
          <Aviso
            tipo="error"
            accion={
              <Boton
                alPulsar={() =>
                  reintentar.mutate(undefined, {
                    onSuccess: ({ sesion: s }) => {
                      if (s.tareaManana) void actualizarRecordatorio({ tarea: s.tareaManana, fecha: new Date(s.finalizadaEn ?? Date.now()) });
                    },
                  })
                }
                cargando={reintentar.isPending}
                textoCargando="Analizando… puede tardar un minuto"
              >
                Analizar otra vez
              </Boton>
            }
          >
            {reintentar.isError ? mensajeDeError(reintentar.error) : "El análisis de esta sesión no se pudo completar. Tu conversación está guardada: vuelve a pedirlo."}
          </Aviso>
        )}
        {volver}
      </Pantalla>
    );
  }

  return (
    <Pantalla>
      <View style={{ gap: esp.xs }}>
        <Texto suave>{NOMBRES_TIPO_SESION[sesion.tipo]}</Texto>
        <Titulo>{evaluacion ? "Tu nivel" : "Resumen de la sesión"}</Titulo>
      </View>

      {leccion ? (
        <Aviso tipo={leccion.objetivosCumplidos ? "exito" : "info"}>
          {`${leccion.objetivosCumplidos ? "Unidad completada" : "Unidad todavía en curso"}${leccion.unidad ? `: ${leccion.unidad.titulo}` : ""}. ${leccion.porQue}${
            leccion.unidadSiguiente && leccion.objetivosCumplidos ? ` Siguiente: ${leccion.unidadSiguiente.titulo}.` : ""
          }`}
        </Aviso>
      ) : null}

      {evaluacion?.comparacion ? (
        <Tarjeta>
          <Titulo nivel={3}>Qué ha cambiado</Titulo>
          {filasComparacion(evaluacion.comparacion).map((fila) => (
            <View
              key={fila.nombre}
              style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: esp.s, flexWrap: "wrap" }}
              accessible
              accessibilityLabel={fila.etiqueta}
            >
              <Texto negrita={fila.nombre === "Nivel global"}>{fila.nombre}</Texto>
              <View style={{ flexDirection: "row", alignItems: "center", gap: esp.m }}>
                <Texto estilo={{ fontFamily: letra.tituloFuerte, fontSize: tam.cuerpo }}>{fila.niveles}</Texto>
                <Texto
                  negrita
                  tamano={tam.etiqueta}
                  estilo={{ color: fila.cambio === "sube" ? color.exito : fila.cambio === "baja" ? color.aviso : color.tintaSuave }}
                >
                  {fila.flecha}
                </Texto>
              </View>
            </View>
          ))}
          <Enfasis texto={evaluacion.comparacion.comentario} estilo={{ color: color.tinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }} />
        </Tarjeta>
      ) : null}

      {evaluacion ? (
        <Tarjeta>
          {DESTREZAS.map((destreza) => (
            <View key={destreza} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }} accessible accessibilityLabel={`${NOMBRES_DESTREZA[destreza]}: ${evaluacion.niveles[destreza] ?? "sin evaluar"}`}>
              <Texto>{NOMBRES_DESTREZA[destreza]}</Texto>
              <Texto estilo={{ fontFamily: letra.tituloFuerte, fontSize: tam.titulo, color: color.acentoTinta }}>{evaluacion.niveles[destreza] ?? "—"}</Texto>
            </View>
          ))}
          <Enfasis texto={evaluacion.justificacion} estilo={{ color: color.tintaSuave, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }} />
        </Tarjeta>
      ) : null}

      {analisis ? (
        <>
          <Enfasis texto={analisis.resumen} estilo={{ color: color.tinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }} />
          <Resalte titulo="Tarea para mañana">{analisis.tareaManana}</Resalte>

          {analisis.puntosFuertes.length ? (
            <Tarjeta>
              <Titulo nivel={3}>Lo que has hecho bien</Titulo>
              {analisis.puntosFuertes.map((punto, i) => (
                <View key={i} style={{ flexDirection: "row", gap: esp.s }}>
                  <CheckCircle2 color={color.exito} size={20} />
                  <View style={{ flex: 1 }}>
                    <Enfasis texto={punto} estilo={{ color: color.tinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 24 }} />
                  </View>
                </View>
              ))}
            </Tarjeta>
          ) : null}

          <Tarjeta>
            <Titulo nivel={3}>{analisis.errores.length ? `Errores (${analisis.errores.length})` : "Errores"}</Titulo>
            {analisis.errores.length === 0 ? <Texto suave>Ninguno en esta sesión.</Texto> : null}
            {analisis.errores.map((error, i) => (
              <View key={`${error.clavePatron}-${i}`} style={{ gap: esp.xs, paddingTop: i ? esp.m : 0, borderTopWidth: i ? 1 : 0, borderTopColor: color.linea }}>
                <View style={{ flexDirection: "row", gap: esp.s, alignItems: "center" }}>
                  <CircleAlert color={error.gravedad === "menor" ? color.aviso : color.peligro} size={18} />
                  <Texto suave tamano={tam.etiqueta}>
                    {`${error.nuevo ? "Nuevo" : "Repetido"} · ${error.gravedad === "cambia_sentido" ? "cambia el sentido" : error.gravedad}`}
                  </Texto>
                </View>
                <Texto estilo={{ textDecorationLine: "line-through", color: color.peligro }}>{error.dicho}</Texto>
                <Texto negrita estilo={{ color: color.exito }}>{error.correccion}</Texto>
                <Enfasis texto={error.explicacion} estilo={{ color: color.tintaSuave, fontFamily: letra.texto, fontSize: tam.etiqueta, lineHeight: 22 }} />
              </View>
            ))}
          </Tarjeta>

          <Tarjeta>
            <Titulo nivel={3}>Expresiones nuevas</Titulo>
            {analisis.expresionesNuevas.length === 0 ? (
              <Texto suave>Ninguna esta vez.</Texto>
            ) : (
              <Texto suave tamano={tam.etiqueta}>{`${plural(analisis.expresionesNuevas.length, "tarjeta nueva", "tarjetas nuevas")} para tus repasos.`}</Texto>
            )}
            {analisis.expresionesNuevas.map((e, i) => (
              <View key={i} style={{ gap: 2 }}>
                <Texto negrita>{e.expresion}</Texto>
                <Texto suave>{e.traduccion}</Texto>
              </View>
            ))}
          </Tarjeta>

          {analisis.erroresSuperados.length ? (
            <Aviso tipo="exito">{`Has superado ${plural(analisis.erroresSuperados.length, "error", "errores")} que repetías.`}</Aviso>
          ) : null}
        </>
      ) : null}

      {volver}
    </Pantalla>
  );
}
