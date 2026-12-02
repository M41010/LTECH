import { router } from "expo-router";
import { useState } from "react";
import { DESARROLLO, fetchApi, SERVIDOR_POR_DEFECTO } from "@/config";
import { crearClienteApi, mensajeDeError } from "@/logica/api";
import { normalizarUrlApi } from "@/logica/url";
import { useSesion } from "@/sesion";
import { Aviso, Boton, Campo, Pantalla, Texto } from "@/ui/basicos";

/**
 * La dirección de la web de LTECH (que reenvía `/api/*`). Antes de guardarla se comprueba que responde
 * `GET /api/salud`, para no dejar la app apuntando a otra cosa. Cambiarla cierra la sesión: un token solo vale para
 * el servidor que lo dio.
 */
export default function Servidor() {
  const { servidor, usuario, cambiarServidor } = useSesion();
  const [texto, setTexto] = useState(servidor ?? SERVIDOR_POR_DEFECTO ?? "");
  const [error, setError] = useState<string | null>(null);
  const [comprobando, setComprobando] = useState(false);

  const guardar = async () => {
    const resultado = normalizarUrlApi(texto, { desarrollo: DESARROLLO });
    if (!resultado.ok) {
      setError(resultado.mensaje);
      return;
    }
    setError(null);
    setComprobando(true);
    try {
      const salud = await crearClienteApi({ base: resultado.url, fetch: fetchApi }).pedir<{ estado?: string }>("/salud", { plazoMs: 10_000 });
      if (salud?.estado !== "ok") throw new Error("respuesta inesperada");
      await cambiarServidor(resultado.url);
      if (router.canGoBack()) router.back();
    } catch (e) {
      setError(
        e instanceof Error && e.message === "respuesta inesperada"
          ? "Esa dirección responde, pero no es la de LTECH. Revisa la IP y el puerto (el de la web, 3300 en Docker)."
          : mensajeDeError(e),
      );
    } finally {
      setComprobando(false);
    }
  };

  return (
    <Pantalla>
      <Texto>
        La dirección de la web de LTECH. En casa, la IP de tu ordenador en la red local con el puerto de la web, por
        ejemplo http://192.168.1.20:3300.
      </Texto>
      {!DESARROLLO ? <Texto suave>Esta versión solo se conecta por https://.</Texto> : null}
      <Campo
        etiqueta="Dirección del servidor"
        value={texto}
        onChangeText={setTexto}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        onSubmitEditing={guardar}
        error={error}
        placeholder="http://192.168.1.20:3300"
      />
      {usuario ? <Aviso>Si cambias de servidor, tendrás que volver a entrar.</Aviso> : null}
      <Boton grande alPulsar={guardar} cargando={comprobando} textoCargando="Comprobando…" desactivado={!texto.trim()}>
        Guardar
      </Boton>
    </Pantalla>
  );
}
