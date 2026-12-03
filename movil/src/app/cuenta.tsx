import type { Usuario } from "@nucleo/tipos";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, KeyRound, LogOut, Trash2, UserRound } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { borrarExportaciones, guardarYCompartir } from "@/exportar";
import { ErrorApi, mensajeDeError } from "@/logica/api";
import {
  confirmaBorrado,
  descargarExportacion,
  FRASE_BORRAR,
  LONGITUD_MINIMA_CONTRASENA,
  problemaContrasenaNueva,
  textoContrasenaCambiada,
} from "@/logica/cuenta";
import { useApi, useSesion } from "@/sesion";
import { esp, tam, useTema } from "@/tema";
import { Aviso, Boton, Campo, Pantalla, Tarjeta, Texto, Titulo } from "@/ui/basicos";

/** Los mensajes por campo de un `400 datos_invalidos` o un `403 contrasena_incorrecta`; si no los hay, el general. */
function separarError(error: unknown, campos: readonly string[]): { campos: Record<string, string>; general: string | null } {
  if (error instanceof ErrorApi && error.campos) {
    const propios = Object.fromEntries(Object.entries(error.campos).filter(([campo]) => campos.includes(campo)));
    if (Object.keys(propios).length > 0) return { campos: propios, general: null };
  }
  return { campos: {}, general: mensajeDeError(error) };
}

function Seccion({ titulo, icono, children }: { titulo: string; icono: ReactNode; children: ReactNode }) {
  return (
    <Tarjeta>
      <View style={{ flexDirection: "row", alignItems: "center", gap: esp.s }}>
        {icono}
        <Titulo nivel={3}>{titulo}</Titulo>
      </View>
      {children}
    </Tarjeta>
  );
}

function CambiarContrasena() {
  const api = useApi();
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [errores, setErrores] = useState<{ campos: Record<string, string>; general: string | null } | null>(null);
  const cambiar = useMutation({
    mutationFn: () => api.put<{ sesionesCerradas: number }>("/cuenta/contrasena", { actual, nueva }),
    onSuccess: () => {
      setActual("");
      setNueva("");
      setRepetida("");
    },
    onError: (error) => setErrores(separarError(error, ["actual", "nueva"])),
  });

  const enviar = () => {
    cambiar.reset();
    const problema = !actual ? { campo: "actual", mensaje: "Escribe tu contraseña actual." } : problemaContrasenaNueva(nueva, repetida);
    if (problema) {
      setErrores({ campos: { [problema.campo]: problema.mensaje }, general: null });
      return;
    }
    setErrores(null);
    cambiar.mutate();
  };

  return (
    <>
      <Texto suave>Al cambiarla se cierran tus sesiones en los demás dispositivos y en la web; esta sigue abierta.</Texto>
      <Campo
        etiqueta="Contraseña actual"
        value={actual}
        onChangeText={setActual}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        error={errores?.campos.actual}
      />
      <Campo
        etiqueta="Contraseña nueva"
        value={nueva}
        onChangeText={setNueva}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        error={errores?.campos.nueva}
      />
      <Texto suave tamano={tam.etiqueta}>
        {`Al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres, sin tu nombre ni tu correo, y que no sea una contraseña conocida.`}
      </Texto>
      <Campo
        etiqueta="Repite la contraseña nueva"
        value={repetida}
        onChangeText={setRepetida}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={enviar}
        error={errores?.campos.repetida}
      />
      {errores?.general ? <Aviso tipo="error">{errores.general}</Aviso> : null}
      {cambiar.isSuccess ? <Aviso tipo="exito">{textoContrasenaCambiada(cambiar.data.sesionesCerradas)}</Aviso> : null}
      <Boton variante="secundario" alPulsar={enviar} cargando={cambiar.isPending} textoCargando="Cambiando…">
        Cambiar la contraseña
      </Boton>
    </>
  );
}

function ExportarDatos() {
  const api = useApi();
  const { color } = useTema();
  const exportar = useMutation({ mutationFn: async () => guardarYCompartir(await descargarExportacion(api)) });
  // La copia en claro de la caché se borra al entrar y al salir de la pantalla, no al terminar de compartir: en
  // Android, la app de destino puede seguir leyéndola cuando `shareAsync` ya ha vuelto (`exportar.ts`).
  useEffect(() => {
    borrarExportaciones();
    return () => borrarExportaciones();
  }, []);
  return (
    <>
      <Texto suave>
        Un archivo JSON con todo lo que LTECH guarda de ti, ya descifrado: tus idiomas y niveles, cada sesión con sus
        mensajes y su análisis, tus errores, tu vocabulario y tus evaluaciones. Se abre el menú de compartir para que lo
        guardes donde quieras. Guárdalo en un sitio seguro: lleva todo lo que has escrito.
      </Texto>
      {exportar.isError ? <Aviso tipo="error">{mensajeDeError(exportar.error)}</Aviso> : null}
      <Boton
        variante="secundario"
        alPulsar={() => exportar.mutate()}
        cargando={exportar.isPending}
        textoCargando="Preparando tus datos…"
        icono={<Download color={color.tinta} size={20} />}
      >
        Descargar mis datos
      </Boton>
    </>
  );
}

function BorrarCuenta() {
  const { borrarCuenta } = useSesion();
  const { color } = useTema();
  const [abierto, setAbierto] = useState(false);
  const [contrasena, setContrasena] = useState("");
  const [frase, setFrase] = useState("");
  const [errores, setErrores] = useState<{ campos: Record<string, string>; general: string | null } | null>(null);
  const borrar = useMutation({
    mutationFn: () => borrarCuenta(contrasena),
    onError: (error) => setErrores(separarError(error, ["contrasena"])),
  });

  const cancelar = () => {
    borrar.reset();
    setErrores(null);
    setContrasena("");
    setFrase("");
    setAbierto(false);
  };

  if (!abierto) {
    return (
      <>
        <Texto suave>
          Se borra todo, ya y sin vuelta atrás: tus idiomas, sesiones y mensajes, errores, vocabulario y evaluaciones, y se
          cierran tus sesiones en todos los dispositivos. Si quieres guardar una copia, descarga antes tus datos.
        </Texto>
        <Boton variante="peligro" alPulsar={() => setAbierto(true)} icono={<Trash2 color={color.peligro} size={20} />}>
          Borrar mi cuenta
        </Boton>
      </>
    );
  }

  const listo = confirmaBorrado(frase) && contrasena.length > 0;
  return (
    <Aviso
      tipo="error"
      accion={
        <View style={{ gap: esp.m }}>
          <Campo
            etiqueta="Tu contraseña"
            value={contrasena}
            onChangeText={setContrasena}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            error={errores?.campos.contrasena}
          />
          <Campo
            etiqueta={`Escribe ${FRASE_BORRAR} para confirmar`}
            value={frase}
            onChangeText={setFrase}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
          />
          {errores?.general ? <Aviso tipo="error">{errores.general}</Aviso> : null}
          <Boton
            variante="peligro"
            alPulsar={() => {
              setErrores(null);
              borrar.mutate();
            }}
            desactivado={!listo}
            cargando={borrar.isPending}
            textoCargando="Borrando…"
            pista={listo ? undefined : `Escribe tu contraseña y ${FRASE_BORRAR} para poder borrarla`}
          >
            Borrar para siempre
          </Boton>
          <Boton variante="sutil" alPulsar={cancelar} desactivado={borrar.isPending}>
            Cancelar
          </Boton>
        </View>
      }
    >
      {`¿Borrar tu cuenta para siempre? No se puede deshacer: no queda ninguna copia en LTECH. Para confirmar, escribe tu contraseña y la palabra ${FRASE_BORRAR}.`}
    </Aviso>
  );
}

/** «Tu cuenta» (ADR 0016): tus datos, cambiar la contraseña, descargar tus datos, salir y borrar la cuenta. */
export default function Cuenta() {
  const { usuario, salir, servidor } = useSesion();
  const api = useApi();
  const { color } = useTema();
  const [saliendo, setSaliendo] = useState(false);
  // Lo guardado al entrar, al día con la API (el nombre puede haber cambiado desde la web).
  const yo = useQuery({ queryKey: ["yo"], queryFn: ({ signal }) => api.get<{ usuario: Usuario }>("/auth/yo", signal) });
  const datos = yo.data?.usuario ?? usuario;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Pantalla>
        <Seccion titulo="Tus datos" icono={<UserRound color={color.tintaSuave} size={22} />}>
          <View style={{ gap: esp.xs }}>
            <Texto negrita>{datos?.nombre}</Texto>
            <Texto suave>{datos?.correo}</Texto>
            <Texto suave tamano={tam.etiqueta}>{`Servidor: ${servidor ?? "—"}`}</Texto>
          </View>
          <Texto suave tamano={tam.etiqueta}>El nombre se cambia desde la web de LTECH, en «Tu cuenta».</Texto>
        </Seccion>

        <Seccion titulo="Contraseña" icono={<KeyRound color={color.tintaSuave} size={22} />}>
          <CambiarContrasena />
        </Seccion>

        <Seccion titulo="Descargar tus datos" icono={<Download color={color.tintaSuave} size={22} />}>
          <ExportarDatos />
        </Seccion>

        <Seccion titulo="Salir" icono={<LogOut color={color.tintaSuave} size={22} />}>
          <Texto suave>Cierra la sesión en este teléfono. Para cerrarla en todos los dispositivos, ve a «Ajustes».</Texto>
          <Boton
            variante="secundario"
            alPulsar={() => {
              setSaliendo(true);
              void salir();
            }}
            cargando={saliendo}
            textoCargando="Saliendo…"
          >
            Salir
          </Boton>
        </Seccion>

        <Seccion titulo="Borrar la cuenta" icono={<Trash2 color={color.peligro} size={22} />}>
          <BorrarCuenta />
        </Seccion>
      </Pantalla>
    </KeyboardAvoidingView>
  );
}
