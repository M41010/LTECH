import { router } from "expo-router";
import { Bell, Minus, Plus } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Linking, Switch, View } from "react-native";
import { mensajeDeError } from "@/logica/api";
import { type AjustesRecordatorio, type EstadoPermiso, moverHora, PASO_MINUTOS, RECORDATORIO_POR_DEFECTO, textoHora } from "@/logica/recordatorio";
import { actualizarRecordatorio, guardarAjustes, leerAjustes, leerPermiso, pedirPermiso, RECORDATORIO_DISPONIBLE } from "@/recordatorio";
import { useSesion } from "@/sesion";
import { esp, letra, PULSABLE, tam, useTema } from "@/tema";
import { Aviso, Boton, Pantalla, Tarjeta, Texto, Titulo } from "@/ui/basicos";

/**
 * El recordatorio: activarlo pide permiso de notificaciones, pero antes se explica para qué (una notificación local
 * al día, a la hora que elijas). Si el sistema lo deniega del todo, se manda a los ajustes del sistema.
 */
function Recordatorio() {
  const { color } = useTema();
  const [ajustes, setAjustes] = useState<AjustesRecordatorio | null>(null);
  const [permiso, setPermiso] = useState<EstadoPermiso | null>(null);
  /** Se ha pulsado «Activar» y falta el permiso: se enseña la explicación antes de pedirlo. */
  const [explicando, setExplicando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([leerAjustes(), leerPermiso()]).then(([a, p]) => {
      setAjustes(a);
      setPermiso(p);
    });
  }, []);

  const aplicar = useCallback(async (nuevos: AjustesRecordatorio) => {
    setAjustes(nuevos);
    setError(null);
    try {
      await guardarAjustes(nuevos);
      await actualizarRecordatorio();
    } catch (e) {
      setError(mensajeDeError(e));
    }
  }, []);

  const activar = async () => {
    if (!ajustes) return;
    const actual = await leerPermiso();
    setPermiso(actual);
    if (actual === "concedido") await aplicar({ ...ajustes, activo: true });
    else setExplicando(true);
  };

  const permitir = async () => {
    if (!ajustes) return;
    const nuevo = await pedirPermiso();
    setPermiso(nuevo);
    setExplicando(false);
    if (nuevo === "concedido") await aplicar({ ...ajustes, activo: true });
  };

  if (!RECORDATORIO_DISPONIBLE) {
    return <Aviso>El recordatorio diario solo está en la app del teléfono (Android o iOS), no en la versión web.</Aviso>;
  }
  if (!ajustes) return null;
  const hora = textoHora(ajustes.hora, ajustes.minuto);

  return (
    <Tarjeta>
      <View style={{ flexDirection: "row", alignItems: "center", gap: esp.m }}>
        <Bell color={color.acentoTinta} size={22} />
        <View style={{ flex: 1 }}>
          <Titulo nivel={3}>Recordatorio diario</Titulo>
          <Texto suave tamano={tam.etiqueta}>
            {ajustes.activo ? `Activado, a las ${hora}` : "Desactivado"}
          </Texto>
        </View>
        <Switch
          accessibilityLabel="Recordatorio diario"
          accessibilityHint={ajustes.activo ? "Lo desactiva" : "Lo activa; puede pedir permiso de notificaciones"}
          value={ajustes.activo}
          onValueChange={(valor) => (valor ? void activar() : void aplicar({ ...ajustes, activo: false }))}
          trackColor={{ true: color.acento, false: color.lineaFuerte }}
          thumbColor={color.superficie}
          style={{ minHeight: PULSABLE }}
        />
      </View>

      {explicando && permiso === "preguntar" ? (
        <Aviso
          accion={
            <View style={{ gap: esp.s }}>
              <Boton alPulsar={() => void permitir()}>Permitir avisos</Boton>
              <Boton variante="sutil" alPulsar={() => setExplicando(false)}>Ahora no</Boton>
            </View>
          }
        >
          {`Para recordarte la sesión, LTECH necesita permiso para mostrar notificaciones. Será un aviso al día a las ${hora}, con la tarea de tu última sesión si la hay. Es una notificación local: se programa en el teléfono y no pasa por ningún servidor.`}
        </Aviso>
      ) : null}

      {permiso === "denegado" && (explicando || ajustes.activo) ? (
        <Aviso tipo="error" accion={<Boton variante="secundario" alPulsar={() => void Linking.openSettings()}>Abrir los ajustes del sistema</Boton>}>
          Las notificaciones de LTECH están desactivadas en el teléfono. Actívalas en los ajustes del sistema y vuelve a activar el recordatorio.
        </Aviso>
      ) : null}

      <View style={{ gap: esp.s }}>
        <Texto negrita tamano={tam.etiqueta}>Hora</Texto>
        <View style={{ flexDirection: "row", alignItems: "center", gap: esp.l }}>
          <Boton
            variante="secundario"
            etiqueta={`${PASO_MINUTOS} minutos antes`}
            alPulsar={() => void aplicar(moverHora(ajustes, -PASO_MINUTOS))}
            icono={<Minus color={color.tinta} size={22} />}
            estilo={{ minWidth: 56 }}
          />
          <View accessible accessibilityRole="text" accessibilityLabel={`Hora del recordatorio: ${hora}`} accessibilityLiveRegion="polite">
            <Texto estilo={{ fontFamily: letra.tituloFuerte, fontSize: tam.cifra, lineHeight: tam.cifra + 6 }}>{hora}</Texto>
          </View>
          <Boton
            variante="secundario"
            etiqueta={`${PASO_MINUTOS} minutos después`}
            alPulsar={() => void aplicar(moverHora(ajustes, PASO_MINUTOS))}
            icono={<Plus color={color.tinta} size={22} />}
            estilo={{ minWidth: 56 }}
          />
        </View>
        {ajustes.hora !== RECORDATORIO_POR_DEFECTO.hora || ajustes.minuto !== RECORDATORIO_POR_DEFECTO.minuto ? (
          <Boton variante="sutil" alPulsar={() => void aplicar({ ...ajustes, hora: RECORDATORIO_POR_DEFECTO.hora, minuto: RECORDATORIO_POR_DEFECTO.minuto })}>
            {`Volver a las ${textoHora(RECORDATORIO_POR_DEFECTO.hora, RECORDATORIO_POR_DEFECTO.minuto)}`}
          </Boton>
        ) : null}
      </View>
      {error ? <Aviso tipo="error">{error}</Aviso> : null}
    </Tarjeta>
  );
}

export default function Ajustes() {
  const { usuario, servidor, salir, salirDeTodo } = useSesion();
  const [cerrando, setCerrando] = useState<"esta" | "todas" | null>(null);
  const [confirmarTodas, setConfirmarTodas] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cerrarTodas = async () => {
    setCerrando("todas");
    setError(null);
    try {
      await salirDeTodo();
    } catch (e) {
      setError(mensajeDeError(e));
      setCerrando(null);
    }
  };

  return (
    <Pantalla bordes={["top"]}>
      <Titulo>Ajustes</Titulo>
      <Recordatorio />

      <Tarjeta>
        <Titulo nivel={3}>Tu cuenta</Titulo>
        <View style={{ gap: esp.xs }}>
          <Texto negrita>{usuario?.nombre}</Texto>
          <Texto suave>{usuario?.correo}</Texto>
          <Texto suave tamano={tam.etiqueta}>{`Servidor: ${servidor ?? "—"}`}</Texto>
        </View>
        <Boton variante="secundario" alPulsar={() => router.push("/cuenta")} pista="Contraseña, descargar tus datos y borrar la cuenta">
          Gestionar tu cuenta
        </Boton>
        <Boton variante="secundario" alPulsar={() => { setCerrando("esta"); void salir(); }} cargando={cerrando === "esta"} textoCargando="Saliendo…">
          Salir
        </Boton>
        {confirmarTodas ? (
          <Aviso
            tipo="error"
            accion={
              <View style={{ gap: esp.s }}>
                <Boton variante="peligro" alPulsar={() => void cerrarTodas()} cargando={cerrando === "todas"} textoCargando="Cerrando…">
                  Cerrar todas las sesiones
                </Boton>
                <Boton variante="sutil" alPulsar={() => setConfirmarTodas(false)}>Cancelar</Boton>
              </View>
            }
          >
            Se cerrarán todas tus sesiones: este teléfono, otros dispositivos y la web. Tendrás que volver a entrar en cada uno.
          </Aviso>
        ) : (
          <Boton variante="sutil" alPulsar={() => setConfirmarTodas(true)}>
            Salir en todos los dispositivos
          </Boton>
        )}
        {error ? <Aviso tipo="error">{error}</Aviso> : null}
      </Tarjeta>
    </Pantalla>
  );
}
