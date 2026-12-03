import type { Mensaje, PalabraDudosa, Transcripcion } from "@nucleo/tipos";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Mic, Send, Square, Volume2 } from "lucide-react-native";
import { type ComponentRef, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useCapacidades, useDetalleSesion, useFinalizarSesion } from "@/consultas";
import { ErrorApi, mensajeDeError } from "@/logica/api";
import {
  AVISO_LONGITUD_MENSAJE,
  type DatosVoz,
  estadoInicialChat,
  estaRespondiendo,
  LONGITUD_MAXIMA_MENSAJE,
  puedeEnviar,
  puedeTerminar,
  reducirChat,
} from "@/logica/chat";
import { NOMBRES_TIPO_SESION } from "@/logica/inicio";
import { eventosDelTutor } from "@/logica/sse";
import { anadirDictado, dudosasPresentes, type EstadoReproductor, EXPLICACION_MICROFONO, formatoDuracion, MAX_SEGUNDOS_GRABACION, palabrasMarcadas } from "@/logica/voz";
import { actualizarRecordatorio } from "@/recordatorio";
import { useApi } from "@/sesion";
import { esp, letra, PULSABLE, radio, tam, useTema } from "@/tema";
import { Aviso, Boton, Cargando, ErrorCarga, Texto } from "@/ui/basicos";
import { TextoRico } from "@/ui/TextoRico";
import { usePreferenciaLectura, useGrabadora, useReproductor, VOZ_EN_ESTE_SISTEMA } from "@/voz";

type Burbuja = { clave: string; rol: Mensaje["rol"]; texto: string; provisional?: boolean; porVoz?: boolean };

/** «Escuchar» bajo un mensaje del tutor: carga, suena o se para. Uno a la vez (lo decide el reproductor). */
function BotonEscuchar({ mensajeId, estado, alPulsar }: { mensajeId: string; estado: EstadoReproductor; alPulsar: (id: string) => void }) {
  const { color } = useTema();
  const propio = estado.mensajeId === mensajeId;
  const cargando = propio && estado.fase === "cargando";
  const sonando = propio && estado.fase === "sonando";
  const texto = cargando ? "Cargando el audio…" : sonando ? "Parar" : "Escuchar";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sonando ? "Parar la lectura" : cargando ? "Cargando el audio; pulsa para cancelar" : "Escuchar este mensaje"}
      accessibilityState={{ busy: cargando, selected: sonando || cargando }}
      onPress={() => alPulsar(mensajeId)}
      style={({ pressed }) => [estilos.escuchar, { opacity: pressed ? 0.7 : 1 }]}
    >
      {cargando ? (
        <ActivityIndicator color={color.acentoTinta} size="small" />
      ) : sonando ? (
        <Square color={color.acentoTinta} fill={color.acentoTinta} size={14} />
      ) : (
        <Volume2 color={color.acentoTinta} size={18} />
      )}
      <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.etiqueta }}>{texto}</Text>
    </Pressable>
  );
}

function BurbujaMensaje({ burbuja, escuchar }: { burbuja: Burbuja; escuchar?: { estado: EstadoReproductor; alternar: (id: string) => void } }) {
  const { color } = useTema();
  const tutor = burbuja.rol === "tutor";
  return (
    <View style={{ gap: esp.xs, alignSelf: tutor ? "stretch" : "flex-end", maxWidth: tutor ? undefined : "88%" }}>
      <View
        accessible
        accessibilityLabel={`${tutor ? "Tutor" : burbuja.porVoz ? "Tú, por voz" : "Tú"}: ${burbuja.texto}`}
        style={[
          estilos.burbuja,
          tutor
            ? { backgroundColor: color.superficie, borderColor: color.linea, borderWidth: StyleSheet.hairlineWidth }
            : { backgroundColor: color.acentoSuave },
          burbuja.provisional ? { opacity: 0.75 } : null,
        ]}
      >
        {tutor ? (
          <TextoRico texto={burbuja.texto} />
        ) : (
          <Text style={{ color: color.acentoTinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }}>{burbuja.texto}</Text>
        )}
      </View>
      {!tutor && burbuja.porVoz ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: esp.xs, alignSelf: "flex-end" }} importantForAccessibility="no-hide-descendants">
          <Mic color={color.tintaSuave} size={14} />
          <Text style={{ color: color.tintaSuave, fontFamily: letra.texto, fontSize: tam.pie }}>Dictado por voz</Text>
        </View>
      ) : null}
      {tutor && escuchar && !burbuja.provisional ? <BotonEscuchar mensajeId={burbuja.clave} estado={escuchar.estado} alPulsar={escuchar.alternar} /> : null}
    </View>
  );
}

/** El micrófono: pulsar para grabar y pulsar para parar. Mientras graba, rojo con un cuadrado; mientras transcribe, un indicador. */
function BotonMicrofono({ fase, segundos, alPulsar }: { fase: string; segundos: number; alPulsar: () => void }) {
  const { color } = useTema();
  const grabando = fase === "grabando";
  const ocupado = fase === "pidiendo" || fase === "transcribiendo";
  const etiqueta = grabando
    ? `Parar y transcribir (llevas ${formatoDuracion(segundos)} de ${formatoDuracion(MAX_SEGUNDOS_GRABACION)})`
    : fase === "transcribiendo"
      ? "Transcribiendo lo que has dicho"
      : fase === "pidiendo"
        ? "Preparando el micrófono"
        : "Dictar por voz";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiqueta}
      accessibilityState={{ disabled: ocupado, busy: ocupado, selected: grabando }}
      disabled={ocupado}
      onPress={alPulsar}
      style={({ pressed }) => [
        estilos.redondo,
        grabando
          ? { backgroundColor: color.peligro }
          : { backgroundColor: color.superficie, borderWidth: 1, borderColor: color.lineaFuerte },
        { opacity: pressed ? 0.85 : 1 },
      ]}
    >
      {ocupado ? (
        <ActivityIndicator color={color.tinta} />
      ) : grabando ? (
        <Square color={color.superficie} fill={color.superficie} size={18} />
      ) : (
        <Mic color={color.tinta} size={22} />
      )}
    </Pressable>
  );
}

/**
 * La conversación con el tutor. Cada turno llega en streaming (SSE leído con `expo/fetch`; si el `fetch` no da el
 * cuerpo en streaming, la respuesta aparece entera al final). Si un turno falla, el mensaje se puede reenviar. Al
 * terminar, la API analiza la sesión y se pasa al resumen.
 *
 * Con voz (ADR 0013 y 0018; solo si `GET /api/capacidades` la ofrece): micrófono para dictar (el texto queda en la caja
 * para revisarlo, con las palabras dudosas señaladas), «Escuchar» en cada mensaje del tutor y «Leer respuestas en voz
 * alta».
 */
export default function PantallaSesion() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const sesionId = String(id);
  const api = useApi();
  const { color } = useTema();
  const detalle = useDetalleSesion(sesionId);
  const finalizar = useFinalizarSesion(sesionId);
  const capacidades = useCapacidades();
  const hayVoz = VOZ_EN_ESTE_SISTEMA && capacidades.data?.voz === true;
  const [estado, despachar] = useReducer(reducirChat, undefined, () => estadoInicialChat());
  const [texto, setTexto] = useState("");
  /** Palabras dudosas de lo dictado en la caja; `null` si lo que hay se ha escrito a mano. */
  const [dudosas, setDudosas] = useState<PalabraDudosa[] | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const lista = useRef<FlatList<Burbuja>>(null);
  const caja = useRef<ComponentRef<typeof TextInput>>(null);
  const control = useRef<AbortController | null>(null);

  const { estado: lectura, reproductor } = useReproductor(api, sesionId);
  const [leerEnVozAlta, setLeerEnVozAlta] = usePreferenciaLectura();
  const leerAlTerminar = useRef(false);
  useEffect(() => {
    leerAlTerminar.current = hayVoz && leerEnVozAlta;
  }, [hayVoz, leerEnVozAlta]);

  const grabadora = useGrabadora(
    api,
    sesionId,
    useCallback((transcripcion: Transcripcion) => {
      setTexto((anterior) => anadirDictado(anterior, transcripcion.texto));
      setDudosas((anteriores) => [...(anteriores ?? []), ...transcripcion.palabrasDudosas]);
      caja.current?.focus();
    }, []),
  );

  // Una sesión que ya no está en curso se ve en el resumen (salvo al terminarla aquí: entonces ya se va `terminar`).
  const terminadaAqui = finalizar.isPending || finalizar.isSuccess;
  useEffect(() => {
    if (!detalle.data) return;
    if (detalle.data.sesion.estado === "en_curso") despachar({ tipo: "cargar", mensajes: detalle.data.mensajes });
    else if (!terminadaAqui) router.replace(`/resumen/${sesionId}`);
  }, [detalle.data, sesionId, terminadaAqui]);

  // Al salir de la pantalla se corta el streaming (la API cancela la llamada a la IA).
  useEffect(() => () => control.current?.abort(), []);

  const enviar = useCallback(
    async (contenido: string, voz: DatosVoz | null = null) => {
      despachar({ tipo: "enviar", contenido, voz });
      const senal = new AbortController();
      control.current = senal;
      try {
        const respuesta = await api.abrir(`/sesiones/${encodeURIComponent(sesionId)}/mensajes`, {
          metodo: "POST",
          // Lo dictado va como mensaje por voz, con las palabras dudosas que siguen en el texto (para el análisis).
          cuerpo: voz ? { contenido, origen: "voz", palabrasDudosas: voz.palabrasDudosas } : { contenido },
          cabeceras: { Accept: "text/event-stream" },
          senal: senal.signal,
          plazoMs: null,
        });
        for await (const evento of eventosDelTutor(respuesta, senal.signal)) {
          if (evento.tipo === "delta") despachar({ tipo: "delta", texto: evento.texto });
          else if (evento.tipo === "fin") {
            despachar({ tipo: "fin", mensajeUsuario: evento.mensajeUsuario, mensajeTutor: evento.mensajeTutor });
            if (leerAlTerminar.current) void reproductor.reproducir(evento.mensajeTutor.id);
          }
          // El mensaje ya se guardó: se puede reenviar.
          else despachar({ tipo: "fallo", mensaje: evento.mensaje, codigo: evento.codigo, guardado: true });
        }
      } catch (e) {
        if (senal.signal.aborted) return;
        // No llegó a empezar: no se guardó.
        despachar({ tipo: "fallo", mensaje: mensajeDeError(e), codigo: e instanceof ErrorApi ? e.codigo : "desconocido", guardado: false });
      }
    },
    [api, sesionId, reproductor],
  );

  const alEnviar = () => {
    if (!puedeEnviar(estado, texto)) return;
    const contenido = texto.trim();
    const voz = dudosas ? { palabrasDudosas: dudosasPresentes(contenido, dudosas) } : null;
    setTexto("");
    setDudosas(null);
    void enviar(contenido, voz);
  };

  const alCambiarTexto = (valor: string) => {
    setTexto(valor);
    // Si se borra todo, lo siguiente ya no viene de la voz.
    if (!valor.trim()) setDudosas(null);
  };

  const alPulsarMicrofono = () => {
    // Que no se grabe la voz del tutor.
    reproductor.parar();
    grabadora.alternar();
  };

  const terminar = () =>
    finalizar.mutate(undefined, {
      onSuccess: ({ sesion }) => {
        const tarea = sesion.tareaManana?.trim();
        if (tarea) void actualizarRecordatorio({ tarea, fecha: new Date(sesion.finalizadaEn ?? Date.now()) });
        router.replace(`/resumen/${sesionId}`);
      },
    });

  if (detalle.isPending) return <Cargando texto="Abriendo la sesión…" />;
  if (detalle.isError) {
    return (
      <View style={{ padding: esp.l, backgroundColor: color.fondo, flex: 1 }}>
        <ErrorCarga titulo="No se ha podido abrir la sesión" mensaje={mensajeDeError(detalle.error)} reintentar={() => detalle.refetch()} />
      </View>
    );
  }
  if (finalizar.isPending) {
    return (
      <View style={{ flex: 1, backgroundColor: color.fondo, justifyContent: "center" }}>
        <Cargando texto="El tutor está analizando tu sesión: errores, expresiones nuevas y la tarea para mañana. Puede tardar un minuto." />
      </View>
    );
  }

  const burbujas: Burbuja[] = estado.mensajes.map((m) => ({ clave: m.id, rol: m.rol, texto: m.contenido, porVoz: m.origen === "voz" }));
  if (estado.pendiente !== null) {
    burbujas.push({ clave: "pendiente", rol: "usuario", texto: estado.pendiente, provisional: estado.fase !== "fallo", porVoz: estado.pendienteVoz !== null });
  }
  if (estado.respuesta) burbujas.push({ clave: "respuesta", rol: "tutor", texto: estado.respuesta, provisional: true });
  const respondiendo = estaRespondiendo(estado);
  const tipo = detalle.data.sesion.tipo;
  const escuchar = hayVoz ? { estado: lectura, alternar: (mensajeId: string) => void reproductor.alternar(mensajeId) } : undefined;
  const marcadas = dudosas ? palabrasMarcadas(texto, dudosas) : [];
  const avisoVoz = grabadora.estado.error ?? lectura.error;
  const grabando = grabadora.estado.fase === "grabando";

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: color.fondo }}>
      <Stack.Screen
        options={{
          title: NOMBRES_TIPO_SESION[tipo],
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Terminar la sesión"
              disabled={!puedeTerminar(estado)}
              onPress={() => setConfirmando(true)}
              style={{ minHeight: PULSABLE, minWidth: PULSABLE, justifyContent: "center", paddingHorizontal: esp.s, opacity: puedeTerminar(estado) ? 1 : 0.4 }}
            >
              <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.cuerpo }}>Terminar</Text>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}>
        <FlatList
          ref={lista}
          data={burbujas}
          extraData={lectura}
          keyExtractor={(b) => b.clave}
          renderItem={({ item }) => <BurbujaMensaje burbuja={item} escuchar={escuchar} />}
          contentContainerStyle={{ padding: esp.l, gap: esp.m }}
          onContentSizeChange={() => lista.current?.scrollToEnd({ animated: true })}
          keyboardShouldPersistTaps="handled"
          ListFooterComponent={
            estado.fase === "esperando" ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s }} accessibilityLiveRegion="polite">
                <ActivityIndicator color={color.acento} />
                <Texto suave>El tutor está escribiendo…</Texto>
              </View>
            ) : undefined
          }
        />

        <View style={{ paddingHorizontal: esp.l, gap: esp.s }}>
          {estado.fallo ? (
            <Aviso
              tipo="error"
              accion={
                <View style={{ flexDirection: "row", gap: esp.s, flexWrap: "wrap" }}>
                  <Boton alPulsar={() => estado.pendiente !== null && void enviar(estado.pendiente, estado.pendienteVoz)}>Reenviar</Boton>
                  {!estado.fallo.guardado ? (
                    <Boton
                      variante="sutil"
                      alPulsar={() => {
                        setTexto(estado.pendiente ?? "");
                        setDudosas(estado.pendienteVoz?.palabrasDudosas ?? null);
                        despachar({ tipo: "descartar" });
                      }}
                    >
                      Editar el mensaje
                    </Boton>
                  ) : null}
                </View>
              }
            >
              {estado.fallo.mensaje}
            </Aviso>
          ) : null}

          {hayVoz && grabadora.avisoPermiso === "explicar" ? (
            <Aviso
              accion={
                <View style={{ gap: esp.s }}>
                  <Boton alPulsar={() => void grabadora.pedirPermiso()}>Permitir el micrófono</Boton>
                  <Boton variante="sutil" alPulsar={grabadora.cerrarAvisoPermiso}>Ahora no</Boton>
                </View>
              }
            >
              {EXPLICACION_MICROFONO}
            </Aviso>
          ) : null}
          {hayVoz && grabadora.avisoPermiso === "bloqueado" ? (
            <Aviso
              tipo="error"
              accion={
                <View style={{ flexDirection: "row", gap: esp.s, flexWrap: "wrap" }}>
                  <Boton variante="secundario" alPulsar={grabadora.abrirAjustes}>Abrir los ajustes</Boton>
                  <Boton variante="sutil" alPulsar={grabadora.cerrarAvisoPermiso}>Cerrar</Boton>
                </View>
              }
            >
              {grabadora.mensajePermisoBloqueado}
            </Aviso>
          ) : null}
          {hayVoz && avisoVoz ? (
            <Aviso
              tipo="error"
              accion={
                <Boton
                  variante="sutil"
                  alPulsar={() => {
                    grabadora.limpiarError();
                    reproductor.limpiarError();
                  }}
                >
                  Cerrar el aviso
                </Boton>
              }
            >
              {avisoVoz}
            </Aviso>
          ) : null}

          {confirmando ? (
            <Aviso
              accion={
                <View style={{ gap: esp.s }}>
                  <Boton alPulsar={() => { setConfirmando(false); terminar(); }}>Terminar y ver el resumen</Boton>
                  <Boton variante="sutil" alPulsar={() => setConfirmando(false)}>Seguir hablando</Boton>
                </View>
              }
            >
              ¿Terminas la sesión? El tutor la analizará y ya no podrás escribir más en ella.
            </Aviso>
          ) : null}
          {finalizar.isError ? (
            <Aviso tipo="error" accion={<Boton variante="secundario" alPulsar={terminar}>Reintentar el análisis</Boton>}>
              {mensajeDeError(finalizar.error)}
            </Aviso>
          ) : null}
        </View>

        <View style={[estilos.redactor, { borderTopColor: color.linea, backgroundColor: color.superficie }]}>
          {grabando || grabadora.estado.fase === "transcribiendo" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s }} accessibilityLiveRegion="polite">
              {grabando ? <View style={[estilos.punto, { backgroundColor: color.peligro }]} /> : <ActivityIndicator color={color.acento} size="small" />}
              <Text style={{ color: grabando ? color.peligro : color.tintaSuave, fontFamily: letra.negrita, fontSize: tam.etiqueta, fontVariant: ["tabular-nums"] }}>
                {grabando
                  ? `Grabando ${formatoDuracion(grabadora.segundos)} / ${formatoDuracion(MAX_SEGUNDOS_GRABACION)} · pulsa el cuadrado para terminar`
                  : "Transcribiendo lo que has dicho…"}
              </Text>
            </View>
          ) : null}
          <View style={estilos.fila}>
            <TextInput
              ref={caja}
              accessibilityLabel="Tu mensaje"
              accessibilityHint={marcadas.length > 0 ? `Revisa estas palabras, puede que no se hayan entendido bien: ${marcadas.join(", ")}` : undefined}
              placeholder={tipo === "leccion" ? "Responde a los ejercicios o pregunta…" : "Escribe tu mensaje…"}
              placeholderTextColor={color.tintaSuave}
              value={texto}
              onChangeText={alCambiarTexto}
              multiline
              maxLength={LONGITUD_MAXIMA_MENSAJE}
              style={[
                estilos.campo,
                { color: color.tinta, backgroundColor: color.fondo, borderColor: marcadas.length > 0 ? color.aviso : color.lineaFuerte, fontFamily: letra.texto },
              ]}
            />
            {hayVoz ? <BotonMicrofono fase={grabadora.estado.fase} segundos={grabadora.segundos} alPulsar={alPulsarMicrofono} /> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enviar"
              accessibilityState={{ disabled: !puedeEnviar(estado, texto), busy: respondiendo }}
              disabled={!puedeEnviar(estado, texto)}
              onPress={alEnviar}
              style={[estilos.redondo, { backgroundColor: color.acento, opacity: puedeEnviar(estado, texto) ? 1 : 0.4 }]}
            >
              {respondiendo ? <ActivityIndicator color={color.sobreAcento} /> : <Send color={color.sobreAcento} size={22} />}
            </Pressable>
          </View>
          {marcadas.length > 0 ? (
            <Text style={{ color: color.tintaSuave, fontFamily: letra.texto, fontSize: tam.etiqueta, lineHeight: 21 }}>
              <Text style={{ color: color.aviso, fontFamily: letra.negrita }}>Revisa: </Text>
              {"puede que no se hayan entendido bien "}
              {marcadas.map((palabra, i) => (
                <Text key={`${palabra}-${i}`}>
                  {i > 0 ? ", " : ""}
                  <Text style={{ backgroundColor: color.avisoSuave, color: color.tinta, fontFamily: letra.negrita, textDecorationLine: "underline", textDecorationColor: color.aviso }}>
                    {palabra}
                  </Text>
                </Text>
              ))}
              {". Corrígelas en la caja antes de enviar si hace falta."}
            </Text>
          ) : null}
          {hayVoz ? (
            <View style={estilos.fila}>
              <Text style={{ flex: 1, color: color.tintaSuave, fontFamily: letra.texto, fontSize: tam.etiqueta }}>Leer respuestas en voz alta</Text>
              <Switch
                accessibilityLabel="Leer respuestas en voz alta"
                accessibilityHint="Cada respuesta del tutor sonará sola al terminar de llegar"
                value={leerEnVozAlta}
                onValueChange={(valor) => {
                  setLeerEnVozAlta(valor);
                  if (!valor) reproductor.parar();
                }}
                trackColor={{ true: color.acento, false: color.lineaFuerte }}
                thumbColor={color.superficie}
                style={{ minHeight: PULSABLE }}
              />
            </View>
          ) : null}
        </View>
        {texto.length >= AVISO_LONGITUD_MENSAJE ? (
          <Texto suave tamano={tam.pie} estilo={{ paddingHorizontal: esp.l, paddingBottom: esp.s }}>
            {`${texto.length} de ${LONGITUD_MAXIMA_MENSAJE} caracteres`}
          </Texto>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const estilos = StyleSheet.create({
  burbuja: { borderRadius: radio.l, padding: esp.m },
  redactor: { gap: esp.s, padding: esp.m, borderTopWidth: StyleSheet.hairlineWidth, marginTop: esp.s },
  fila: { flexDirection: "row", alignItems: "flex-end", gap: esp.s },
  campo: { flex: 1, minHeight: PULSABLE, maxHeight: 160, borderWidth: 1, borderRadius: radio.m, paddingHorizontal: esp.m, paddingVertical: esp.s, fontSize: tam.cuerpo },
  redondo: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  escuchar: { flexDirection: "row", alignItems: "center", gap: esp.xs, alignSelf: "flex-start", minHeight: PULSABLE, paddingHorizontal: esp.s },
  punto: { width: 10, height: 10, borderRadius: 5 },
});
