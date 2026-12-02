import { NOMBRES_NOTA, NOTAS, type Nota } from "@nucleo/fsrs";
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { View } from "react-native";
import { invalidarPerfil, useTarjetasPendientes } from "@/consultas";
import { ErrorApi, mensajeDeError } from "@/logica/api";
import { plural } from "@/logica/inicio";
import {
  accionTrasError,
  cuerpoRepaso,
  estadoInicialRepaso,
  formatearIntervalo,
  intervalosPorNota,
  reducirRepaso,
  repasadas,
  tarjetaActual,
} from "@/logica/repaso";
import { useApi } from "@/sesion";
import { esp, letra, tam, useTema } from "@/tema";
import { Aviso, Boton, Cargando, ErrorCarga, Pantalla, Tarjeta, Texto, Titulo, type VarianteBoton } from "@/ui/basicos";

/** Variante de cada botón: «Otra vez» en rojo suave, «Bien» como principal. */
const VARIANTES: Record<Nota, VarianteBoton> = { 1: "peligro", 2: "secundario", 3: "primario", 4: "secundario" };

/**
 * Repaso de las tarjetas que vencen (FSRS). Una tarjeta: la expresión → «Mostrar respuesta» → cuatro botones grandes
 * con lo que tardará en volver con cada nota. Cada nota va a `POST /api/tarjetas/:id/repaso` con el `vence` que se
 * vio, así que reintentar tras un fallo de red no cuenta dos veces.
 */
export default function Repaso() {
  const { perfilId } = useLocalSearchParams<{ perfilId: string }>();
  const id = String(perfilId);
  const api = useApi();
  const consultas = useQueryClient();
  const { color } = useTema();
  const pendientes = useTarjetasPendientes(id);
  const [estado, despachar] = useReducer(reducirRepaso, undefined, () => estadoInicialRepaso([]));
  const empezada = useRef(false);

  // La tanda se copia al llegar: el repaso en curso no cambia aunque la consulta se vuelva a pedir.
  useEffect(() => {
    if (pendientes.data && !empezada.current) {
      empezada.current = true;
      despachar({ tipo: "empezar", cola: pendientes.data.tarjetas });
    }
  }, [pendientes.data]);

  const tarjeta = tarjetaActual(estado);
  const intervalos = useMemo(() => (tarjeta ? intervalosPorNota(tarjeta, new Date()) : null), [tarjeta]);

  const enviar = async (nota: Nota) => {
    if (!tarjeta) return;
    despachar({ tipo: "enviar", nota });
    Haptics.selectionAsync().catch(() => undefined);
    try {
      await api.post(`/tarjetas/${encodeURIComponent(tarjeta.id)}/repaso`, cuerpoRepaso(tarjeta, nota));
      despachar({ tipo: "repasada" });
    } catch (e) {
      despachar(e instanceof ErrorApi ? accionTrasError(e.codigo, e.estado, e.mensaje) : { tipo: "fallo", mensaje: mensajeDeError(e) });
    }
  };

  // Al acabar, el contador de pendientes del inicio se vuelve a pedir.
  useEffect(() => {
    if (estado.fase === "fin" && empezada.current) invalidarPerfil(consultas, id);
  }, [estado.fase, consultas, id]);

  const seguir = async () => {
    const r = await pendientes.refetch();
    if (r.data) despachar({ tipo: "empezar", cola: r.data.tarjetas });
  };

  if (pendientes.isPending) return <Cargando texto="Preparando tus tarjetas…" />;
  if (pendientes.isError) {
    return (
      <Pantalla>
        <ErrorCarga titulo="No se han podido cargar las tarjetas" mensaje={mensajeDeError(pendientes.error)} reintentar={() => pendientes.refetch()} />
      </Pantalla>
    );
  }

  if (!tarjeta) {
    const hechas = repasadas(estado);
    return (
      <Pantalla>
        <Titulo>{hechas ? "¡Repaso hecho!" : "Nada que repasar"}</Titulo>
        <Texto>
          {hechas
            ? `Has repasado ${plural(hechas, "tarjeta")}: ${estado.recuento[3] + estado.recuento[4]} bien o fácil, ${estado.recuento[1] + estado.recuento[2]} con dudas.`
            : "No tienes tarjetas pendientes ahora mismo. Las expresiones nuevas de tus sesiones aparecerán aquí cuando toque repasarlas."}
        </Texto>
        {estado.omitidas ? <Texto suave>{`${plural(estado.omitidas, "tarjeta")} ya no existía y se ha saltado.`}</Texto> : null}
        {hechas && pendientes.data.total > hechas ? (
          <Boton grande alPulsar={() => void seguir()} cargando={pendientes.isRefetching} textoCargando="Cargando…">
            Seguir repasando
          </Boton>
        ) : null}
        <Boton variante={hechas ? "secundario" : "primario"} grande alPulsar={() => router.back()}>
          Volver
        </Boton>
      </Pantalla>
    );
  }

  const mostrando = estado.fase !== "pregunta";
  return (
    <Pantalla>
      <Texto suave>{`Tarjeta ${estado.indice + 1} de ${estado.cola.length}`}</Texto>
      <Tarjeta estilo={{ minHeight: 220, justifyContent: "center", alignItems: "center", paddingVertical: esp.xl }}>
        <Texto estilo={{ fontFamily: letra.titulo, fontSize: tam.titular, lineHeight: tam.titular + 8, textAlign: "center" }}>{tarjeta.expresion}</Texto>
        {mostrando ? (
          <View style={{ gap: esp.s, alignItems: "center", borderTopWidth: 1, borderTopColor: color.linea, paddingTop: esp.m, alignSelf: "stretch" }} accessibilityLiveRegion="polite">
            <Texto negrita tamano={tam.subtitulo} estilo={{ textAlign: "center" }}>{tarjeta.traduccion}</Texto>
            {tarjeta.ejemplo ? <Texto suave estilo={{ textAlign: "center", fontStyle: "italic" }}>{tarjeta.ejemplo}</Texto> : null}
          </View>
        ) : null}
      </Tarjeta>

      {estado.fallo ? <Aviso tipo="error">{`${estado.fallo} Vuelve a elegir la nota para reintentarlo.`}</Aviso> : null}

      {!mostrando ? (
        <Boton grande alPulsar={() => despachar({ tipo: "mostrar" })}>
          Mostrar respuesta
        </Boton>
      ) : (
        <View style={{ gap: esp.s }}>
          <Texto suave tamano={tam.etiqueta}>¿Qué tal la recordabas?</Texto>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: esp.s }}>
            {NOTAS.map((nota) => {
              const intervalo = intervalos ? formatearIntervalo(intervalos[nota]) : "";
              return (
                <Boton
                  key={nota}
                  grande
                  variante={VARIANTES[nota]}
                  alPulsar={() => void enviar(nota)}
                  cargando={estado.fase === "enviando" && estado.nota === nota}
                  desactivado={estado.fase === "enviando"}
                  etiqueta={intervalo ? `${NOMBRES_NOTA[nota]}, vuelve en ${intervalo}` : NOMBRES_NOTA[nota]}
                  estilo={{ flexBasis: "47%", flexGrow: 1 }}
                >
                  {intervalo ? `${NOMBRES_NOTA[nota]} · ${intervalo}` : NOMBRES_NOTA[nota]}
                </Boton>
              );
            })}
          </View>
        </View>
      )}
    </Pantalla>
  );
}
