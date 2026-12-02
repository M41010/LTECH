/**
 * Piezas comunes de la interfaz, con los colores del tema (claro u oscuro) y tamaños táctiles de 48 dp o más. Cada
 * control lleva su rol y su etiqueta para los lectores de pantalla.
 */
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { esp, letra, PULSABLE, radio, tam, useTema } from "@/tema";

// ---- Texto ----

type PropsTexto = { children: ReactNode; estilo?: StyleProp<TextStyle>; suave?: boolean; negrita?: boolean; tamano?: number; lineas?: number };

export function Texto({ children, estilo, suave, negrita, tamano = tam.cuerpo, lineas }: PropsTexto) {
  const { color } = useTema();
  return (
    <Text
      numberOfLines={lineas}
      style={[{ color: suave ? color.tintaSuave : color.tinta, fontFamily: negrita ? letra.negrita : letra.texto, fontSize: tamano, lineHeight: Math.round(tamano * 1.45) }, estilo]}
    >
      {children}
    </Text>
  );
}

/** Títulos en la serifa (Newsreader), como en la web. `nivel` 1 es el de la pantalla. */
export function Titulo({ children, nivel = 1, estilo }: { children: ReactNode; nivel?: 1 | 2 | 3; estilo?: StyleProp<TextStyle> }) {
  const { color } = useTema();
  const tamano = nivel === 1 ? tam.titular : nivel === 2 ? tam.titulo : tam.subtitulo;
  return (
    <Text accessibilityRole="header" style={[{ color: color.tinta, fontFamily: letra.titulo, fontSize: tamano, lineHeight: Math.round(tamano * 1.2) }, estilo]}>
      {children}
    </Text>
  );
}

/** Etiqueta pequeña en mayúsculas («SESIÓN DE HOY»). */
export function Etiqueta({ children }: { children: ReactNode }) {
  const { color } = useTema();
  return <Text style={{ color: color.tintaSuave, fontFamily: letra.negrita, fontSize: tam.pie, letterSpacing: 0.6, textTransform: "uppercase" }}>{children}</Text>;
}

// ---- Contenedores ----

/** Una pantalla con desplazamiento, márgenes y, si se da, «tirar para actualizar». */
export function Pantalla({
  children,
  alActualizar,
  actualizando = false,
  bordes = ["bottom"],
}: {
  children: ReactNode;
  alActualizar?: () => void;
  actualizando?: boolean;
  bordes?: ("top" | "bottom")[];
}) {
  const { color } = useTema();
  return (
    <SafeAreaView edges={bordes} style={{ flex: 1, backgroundColor: color.fondo }}>
      <ScrollView
        contentContainerStyle={estilos.contenido}
        keyboardShouldPersistTaps="handled"
        refreshControl={alActualizar ? <RefreshControl refreshing={actualizando} onRefresh={alActualizar} tintColor={color.acento} colors={[color.acento]} /> : undefined}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Tarjeta({ children, estilo }: { children: ReactNode; estilo?: StyleProp<ViewStyle> }) {
  const { color } = useTema();
  return <View style={[estilos.tarjeta, { backgroundColor: color.superficie, borderColor: color.linea }, estilo]}>{children}</View>;
}

/** La tarea para mañana, con el «resalte» de subrayador (como en la web). */
export function Resalte({ titulo, children }: { titulo: string; children: ReactNode }) {
  const { color } = useTema();
  return (
    <View style={[estilos.resalte, { backgroundColor: color.resalte }]} accessible accessibilityLabel={`${titulo}: ${typeof children === "string" ? children : ""}`}>
      <Text style={{ color: color.resalteTinta, fontFamily: letra.negrita, fontSize: tam.etiqueta }}>{titulo}</Text>
      <Text style={{ color: color.resalteTinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 }}>{children}</Text>
    </View>
  );
}

// ---- Botones ----

export type VarianteBoton = "primario" | "secundario" | "sutil" | "peligro";

type PropsBoton = {
  /** Texto visible; sin él, el botón es solo el icono y `etiqueta` es obligatoria para los lectores de pantalla. */
  children?: string;
  alPulsar: () => void;
  variante?: VarianteBoton;
  icono?: ReactNode;
  desactivado?: boolean;
  cargando?: boolean;
  textoCargando?: string;
  /** Si el texto visible no basta (p. ej. un botón con solo un número). */
  etiqueta?: string;
  pista?: string;
  grande?: boolean;
  estilo?: StyleProp<ViewStyle>;
};

export function Boton({ children, alPulsar, variante = "primario", icono, desactivado, cargando, textoCargando, etiqueta, pista, grande, estilo }: PropsBoton) {
  const { color } = useTema();
  const fondo = { primario: color.acento, secundario: color.superficie, sutil: "transparent", peligro: color.peligroSuave }[variante];
  const tinta = { primario: color.sobreAcento, secundario: color.tinta, sutil: color.acentoTinta, peligro: color.peligro }[variante];
  const borde = variante === "secundario" ? color.lineaFuerte : variante === "peligro" ? color.peligro : "transparent";
  const inactivo = desactivado || cargando;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiqueta ?? (cargando && textoCargando ? textoCargando : children)}
      accessibilityHint={pista}
      accessibilityState={{ disabled: !!inactivo, busy: !!cargando }}
      disabled={inactivo}
      onPress={alPulsar}
      style={({ pressed }) => [
        estilos.boton,
        { backgroundColor: fondo, borderColor: borde, minHeight: grande ? 60 : PULSABLE, opacity: desactivado && !cargando ? 0.5 : pressed ? 0.85 : 1 },
        estilo,
      ]}
    >
      {cargando ? <ActivityIndicator color={tinta} /> : icono}
      {children || (cargando && textoCargando) ? (
      <Text style={{ color: tinta, fontFamily: letra.negrita, fontSize: grande ? tam.subtitulo : tam.cuerpo, textAlign: "center", flexShrink: 1 }}>
        {cargando && textoCargando ? textoCargando : children}
      </Text>
      ) : null}
    </Pressable>
  );
}

// ---- Formularios ----

export function Campo({ etiqueta, error, ...props }: TextInputProps & { etiqueta: string; error?: string | null }) {
  const { color } = useTema();
  return (
    <View style={{ gap: esp.xs }}>
      <Text style={{ color: color.tinta, fontFamily: letra.negrita, fontSize: tam.etiqueta }}>{etiqueta}</Text>
      <TextInput
        accessibilityLabel={etiqueta}
        accessibilityHint={error ?? undefined}
        placeholderTextColor={color.tintaSuave}
        style={[
          estilos.campo,
          { color: color.tinta, backgroundColor: color.superficie, borderColor: error ? color.peligro : color.lineaFuerte, fontFamily: letra.texto },
        ]}
        {...props}
      />
      {error ? <Text style={{ color: color.peligro, fontFamily: letra.texto, fontSize: tam.etiqueta }}>{error}</Text> : null}
    </View>
  );
}

// ---- Estados ----

export function Cargando({ texto = "Cargando…" }: { texto?: string }) {
  const { color } = useTema();
  return (
    <View style={estilos.centro} accessibilityRole="progressbar" accessibilityLabel={texto}>
      <ActivityIndicator size="large" color={color.acento} />
      <Texto suave>{texto}</Texto>
    </View>
  );
}

export type TipoAviso = "info" | "error" | "exito";

/** Un aviso en una caja de color; los errores se anuncian a los lectores de pantalla. */
export function Aviso({ tipo = "info", children, accion }: { tipo?: TipoAviso; children: ReactNode; accion?: ReactNode }) {
  const { color } = useTema();
  const fondo = { info: color.acentoSuave, error: color.peligroSuave, exito: color.exitoSuave }[tipo];
  const tinta = { info: color.acentoTinta, error: color.peligro, exito: color.exito }[tipo];
  return (
    <View
      style={[estilos.aviso, { backgroundColor: fondo }]}
      accessibilityRole={tipo === "error" ? "alert" : undefined}
      accessibilityLiveRegion={tipo === "error" ? "assertive" : "polite"}
    >
      <Text style={{ color: tinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 24 }}>{children}</Text>
      {accion}
    </View>
  );
}

/** Error de una consulta, con «Reintentar». */
export function ErrorCarga({ titulo, mensaje, reintentar }: { titulo: string; mensaje: string; reintentar: () => void }) {
  return (
    <Aviso tipo="error" accion={<Boton variante="secundario" alPulsar={reintentar}>Reintentar</Boton>}>
      {`${titulo}. ${mensaje}`}
    </Aviso>
  );
}

const estilos = StyleSheet.create({
  contenido: { padding: esp.l, gap: esp.l, paddingBottom: esp.xxl },
  tarjeta: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radio.l, padding: esp.l, gap: esp.m },
  resalte: { borderRadius: radio.m, padding: esp.m, gap: esp.xs },
  boton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: esp.s, borderRadius: radio.m, borderWidth: 1, paddingHorizontal: esp.l, paddingVertical: esp.s },
  campo: { minHeight: PULSABLE, borderWidth: 1, borderRadius: radio.m, paddingHorizontal: esp.m, fontSize: tam.cuerpo },
  centro: { alignItems: "center", justifyContent: "center", gap: esp.m, padding: esp.xl },
  aviso: { borderRadius: radio.m, padding: esp.m, gap: esp.m },
});
