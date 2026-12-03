import { Link } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { ErrorApi, mensajeDeError } from "@/logica/api";
import { useSesion } from "@/sesion";
import { esp, letra, PULSABLE, tam, useTema } from "@/tema";
import { Aviso, Boton, Campo, Pantalla, Texto, Titulo } from "@/ui/basicos";

/** Entrar con el correo y la contraseña de la web. La sesión de la app se guarda cifrada en el teléfono. */
export default function Entrar() {
  const { entrar, aviso, servidor } = useSesion();
  const { color } = useTema();
  const [correo, setCorreo] = useState("");
  const [contrasena, setContrasena] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<ErrorApi | Error | null>(null);

  const campos = error instanceof ErrorApi ? error.campos : undefined;
  const alEntrar = async () => {
    setError(null);
    setEnviando(true);
    try {
      await entrar(correo, contrasena);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Pantalla bordes={["top", "bottom"]}>
        <View style={{ gap: esp.s, marginTop: esp.xl }}>
          <Text style={{ color: color.acentoTinta, fontFamily: letra.tituloFuerte, fontSize: tam.titulo, letterSpacing: 1 }}>LTECH</Text>
          <Titulo>Tu tutor de idiomas</Titulo>
          <Texto suave>Entra con la misma cuenta que usas en la web.</Texto>
        </View>

        {aviso ? <Aviso>{aviso}</Aviso> : null}

        <Campo
          etiqueta="Correo"
          value={correo}
          onChangeText={setCorreo}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="next"
          error={campos?.correo}
        />
        <Campo
          etiqueta="Contraseña"
          value={contrasena}
          onChangeText={setContrasena}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={alEntrar}
          error={campos?.contrasena}
        />

        {error && !campos ? <Aviso tipo="error">{error instanceof ErrorApi ? error.mensaje : mensajeDeError(error)}</Aviso> : null}
        {!servidor ? <Aviso tipo="error">Antes de entrar, indica la dirección del servidor de LTECH.</Aviso> : null}

        <Boton grande alPulsar={alEntrar} cargando={enviando} textoCargando="Entrando…" desactivado={!servidor || !correo.trim() || !contrasena}>
          Entrar
        </Boton>

        <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s, flexWrap: "wrap" }}>
          <Texto suave>¿Te han invitado a LTECH?</Texto>
          <Link href="/registro" accessibilityRole="link" accessibilityLabel="Crear una cuenta con tu invitación" style={{ minHeight: PULSABLE, textAlignVertical: "center", paddingVertical: esp.m }}>
            <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.cuerpo, textDecorationLine: "underline" }}>Crear cuenta</Text>
          </Link>
        </View>

        <View style={{ gap: esp.xs }}>
          <Texto suave tamano={tam.etiqueta}>Servidor</Texto>
          <View style={{ flexDirection: "row", alignItems: "center", gap: esp.m, flexWrap: "wrap" }}>
            <Texto>{servidor ?? "Sin configurar"}</Texto>
            <Link href="/servidor" accessibilityRole="button" accessibilityLabel="Cambiar la dirección del servidor" style={{ minHeight: PULSABLE, textAlignVertical: "center", paddingVertical: esp.m }}>
              <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.cuerpo, textDecorationLine: "underline" }}>Cambiar</Text>
            </Link>
          </View>
        </View>
      </Pantalla>
    </KeyboardAvoidingView>
  );
}
