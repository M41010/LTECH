import { Link, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { type CamposRegistro, type DatosRegistro, erroresRegistro, LONGITUD_MINIMA_CONTRASENA, problemasRegistro } from "@/logica/cuenta";
import { useSesion } from "@/sesion";
import { esp, letra, PULSABLE, tam, useTema } from "@/tema";
import { Aviso, Boton, Campo, Pantalla, Texto, Titulo } from "@/ui/basicos";

type Errores = { campos: Partial<Record<CamposRegistro, string>>; general: string | null };

/**
 * Crear una cuenta desde la app (ADR 0016 y 0017). Después de la primera cuenta hace falta una invitación: el código
 * del enlace que te ha mandado quien administra LTECH (vale pegar el enlace entero). Con `ltech://registro?invitacion=…`
 * el código ya viene escrito.
 */
export default function Registro() {
  const { registrar, servidor } = useSesion();
  const { color } = useTema();
  const parametros = useLocalSearchParams<{ invitacion?: string }>();
  const [datos, setDatos] = useState<DatosRegistro>({
    nombre: "",
    correo: "",
    contrasena: "",
    repetida: "",
    invitacion: typeof parametros.invitacion === "string" ? parametros.invitacion : "",
    tokenPrimeraCuenta: "",
  });
  const [errores, setErrores] = useState<Errores | null>(null);
  /** La API ha dicho que es la primera cuenta y necesita el código de TOKEN_PRIMERA_CUENTA. */
  const [pideToken, setPideToken] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const cambiar = (campo: keyof DatosRegistro) => (valor: string) => {
    setDatos((d) => ({ ...d, [campo]: valor }));
    if (errores?.campos[campo]) setErrores({ ...errores, campos: { ...errores.campos, [campo]: undefined } });
  };

  const alCrear = async () => {
    const problemas = problemasRegistro(datos);
    if (Object.keys(problemas).length > 0) {
      setErrores({ campos: problemas, general: null });
      return;
    }
    setErrores(null);
    setEnviando(true);
    try {
      await registrar(datos);
    } catch (e) {
      const { campos, general, pideToken: pide } = erroresRegistro(e);
      if (pide) setPideToken(true);
      setErrores({ campos, general });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Pantalla>
        <View style={{ gap: esp.s }}>
          <Titulo>Crear tu cuenta</Titulo>
          <Texto suave>
            Para crear una cuenta hace falta una invitación de quien administra LTECH. Pega aquí el código o el enlace
            entero que te ha mandado.
          </Texto>
        </View>

        <Campo
          etiqueta="Código de invitación (opcional)"
          value={datos.invitacion}
          onChangeText={cambiar("invitacion")}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          error={errores?.campos.invitacion}
        />
        <Campo etiqueta="Nombre" value={datos.nombre} onChangeText={cambiar("nombre")} autoComplete="name" textContentType="name" error={errores?.campos.nombre} />
        <Campo
          etiqueta="Correo"
          value={datos.correo}
          onChangeText={cambiar("correo")}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          error={errores?.campos.correo}
        />
        <Campo
          etiqueta="Contraseña"
          value={datos.contrasena}
          onChangeText={cambiar("contrasena")}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          error={errores?.campos.contrasena}
        />
        <Texto suave tamano={tam.etiqueta}>
          {`Al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres, sin tu nombre ni tu correo, y que no sea una contraseña conocida.`}
        </Texto>
        <Campo
          etiqueta="Repite la contraseña"
          value={datos.repetida}
          onChangeText={cambiar("repetida")}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType={pideToken ? "next" : "go"}
          onSubmitEditing={pideToken ? undefined : alCrear}
          error={errores?.campos.repetida}
        />
        {pideToken ? (
          <Campo
            etiqueta="Código de la primera cuenta"
            value={datos.tokenPrimeraCuenta}
            onChangeText={cambiar("tokenPrimeraCuenta")}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="go"
            onSubmitEditing={alCrear}
            error={errores?.campos.tokenPrimeraCuenta}
          />
        ) : null}

        {errores?.general ? <Aviso tipo="error">{errores.general}</Aviso> : null}
        {!servidor ? <Aviso tipo="error">Antes de crear la cuenta, indica la dirección del servidor de LTECH en «Entrar».</Aviso> : null}

        <Boton grande alPulsar={alCrear} cargando={enviando} textoCargando="Creando la cuenta…" desactivado={!servidor}>
          Crear la cuenta
        </Boton>

        <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s, flexWrap: "wrap" }}>
          <Texto suave>¿Ya tienes cuenta?</Texto>
          <Link href="/entrar" replace accessibilityRole="link" accessibilityLabel="Entrar con tu cuenta" style={{ minHeight: PULSABLE, textAlignVertical: "center", paddingVertical: esp.m }}>
            <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.cuerpo, textDecorationLine: "underline" }}>Entrar</Text>
          </Link>
        </View>
      </Pantalla>
    </KeyboardAvoidingView>
  );
}
