import type { Mensaje } from "@nucleo/tipos";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Send } from "lucide-react-native";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useDetalleSesion, useFinalizarSesion } from "@/consultas";
import { ErrorApi, mensajeDeError } from "@/logica/api";
import {
  AVISO_LONGITUD_MENSAJE,
  estadoInicialChat,
  estaRespondiendo,
  LONGITUD_MAXIMA_MENSAJE,
  puedeEnviar,
  puedeTerminar,
  reducirChat,
} from "@/logica/chat";
import { NOMBRES_TIPO_SESION } from "@/logica/inicio";
import { eventosDelTutor } from "@/logica/sse";
import { actualizarRecordatorio } from "@/recordatorio";
import { useApi } from "@/sesion";
import { esp, letra, PULSABLE, radio, tam, useTema } from "@/tema";
import { Aviso, Boton, Cargando, ErrorCarga, Texto } from "@/ui/basicos";
import { TextoRico } from "@/ui/TextoRico";

type Burbuja = { clave: string; rol: Mensaje["rol"]; texto: string; provisional?: boolean };

function BurbujaMensaje({ burbuja }: { burbuja: Burbuja }) {
  const { color } = useTema();
  const tutor = burbuja.rol === "tutor";
  return (
    <View
      accessible
      accessibilityLabel={`${tutor ? "Tutor" : "Tú"}: ${burbuja.texto}`}
      style={[
        estilos.burbuja,
        tutor
          ? { alignSelf: "stretch", backgroundColor: color.superficie, borderColor: color.linea, borderWidth: StyleSheet.hairlineWidth }
          : { alignSelf: "flex-end", maxWidth: "88%", backgroundColor: color.acentoSuave },
        burbuja.provisional ? { opacity: 0.75 } : null,
      ]}
    >
      {tutor ? (
        <TextoRico texto={burbuja.texto} />
      ) : (
        <Text style={{ color: color.acentoTinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }}>{burbuja.texto}</Text>
      )}
    </View>
  );
}

/**
 * La conversación con el tutor. Cada turno llega en streaming (SSE leído con `expo/fetch`; si el `fetch` no da el
 * cuerpo en streaming, la respuesta aparece entera al final). Si un turno falla, el mensaje se puede reenviar. Al
 * terminar, la API analiza la sesión y se pasa al resumen.
 */
export default function PantallaSesion() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const sesionId = String(id);
  const api = useApi();
  const { color } = useTema();
  const detalle = useDetalleSesion(sesionId);
  const finalizar = useFinalizarSesion(sesionId);
  const [estado, despachar] = useReducer(reducirChat, undefined, () => estadoInicialChat());
  const [texto, setTexto] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const lista = useRef<FlatList<Burbuja>>(null);
  const control = useRef<AbortController | null>(null);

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
    async (contenido: string) => {
      despachar({ tipo: "enviar", contenido });
      const senal = new AbortController();
      control.current = senal;
      try {
        const respuesta = await api.abrir(`/sesiones/${encodeURIComponent(sesionId)}/mensajes`, {
          metodo: "POST",
          cuerpo: { contenido },
          cabeceras: { Accept: "text/event-stream" },
          senal: senal.signal,
          plazoMs: null,
        });
        for await (const evento of eventosDelTutor(respuesta, senal.signal)) {
          if (evento.tipo === "delta") despachar({ tipo: "delta", texto: evento.texto });
          else if (evento.tipo === "fin") despachar({ tipo: "fin", mensajeUsuario: evento.mensajeUsuario, mensajeTutor: evento.mensajeTutor });
          // El mensaje ya se guardó: se puede reenviar.
          else despachar({ tipo: "fallo", mensaje: evento.mensaje, codigo: evento.codigo, guardado: true });
        }
      } catch (e) {
        if (senal.signal.aborted) return;
        // No llegó a empezar: no se guardó.
        despachar({ tipo: "fallo", mensaje: mensajeDeError(e), codigo: e instanceof ErrorApi ? e.codigo : "desconocido", guardado: false });
      }
    },
    [api, sesionId],
  );

  const alEnviar = () => {
    if (!puedeEnviar(estado, texto)) return;
    const contenido = texto.trim();
    setTexto("");
    void enviar(contenido);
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

  const burbujas: Burbuja[] = estado.mensajes.map((m) => ({ clave: m.id, rol: m.rol, texto: m.contenido }));
  if (estado.pendiente !== null) burbujas.push({ clave: "pendiente", rol: "usuario", texto: estado.pendiente, provisional: estado.fase !== "fallo" });
  if (estado.respuesta) burbujas.push({ clave: "respuesta", rol: "tutor", texto: estado.respuesta, provisional: true });
  const respondiendo = estaRespondiendo(estado);
  const tipo = detalle.data.sesion.tipo;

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
          keyExtractor={(b) => b.clave}
          renderItem={({ item }) => <BurbujaMensaje burbuja={item} />}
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
                  <Boton alPulsar={() => estado.pendiente !== null && void enviar(estado.pendiente)}>Reenviar</Boton>
                  {!estado.fallo.guardado ? (
                    <Boton
                      variante="sutil"
                      alPulsar={() => {
                        setTexto(estado.pendiente ?? "");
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
          <TextInput
            accessibilityLabel="Tu mensaje"
            placeholder={tipo === "leccion" ? "Responde a los ejercicios o pregunta…" : "Escribe tu mensaje…"}
            placeholderTextColor={color.tintaSuave}
            value={texto}
            onChangeText={setTexto}
            multiline
            maxLength={LONGITUD_MAXIMA_MENSAJE}
            style={[estilos.campo, { color: color.tinta, backgroundColor: color.fondo, borderColor: color.lineaFuerte, fontFamily: letra.texto }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enviar"
            accessibilityState={{ disabled: !puedeEnviar(estado, texto), busy: respondiendo }}
            disabled={!puedeEnviar(estado, texto)}
            onPress={alEnviar}
            style={[estilos.enviar, { backgroundColor: color.acento, opacity: puedeEnviar(estado, texto) ? 1 : 0.4 }]}
          >
            {respondiendo ? <ActivityIndicator color={color.sobreAcento} /> : <Send color={color.sobreAcento} size={22} />}
          </Pressable>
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
  redactor: { flexDirection: "row", alignItems: "flex-end", gap: esp.s, padding: esp.m, borderTopWidth: StyleSheet.hairlineWidth, marginTop: esp.s },
  campo: { flex: 1, minHeight: PULSABLE, maxHeight: 160, borderWidth: 1, borderRadius: radio.m, paddingHorizontal: esp.m, paddingVertical: esp.s, fontSize: tam.cuerpo },
  enviar: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
});
