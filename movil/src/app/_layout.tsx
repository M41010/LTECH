import { AtkinsonHyperlegible_400Regular } from "@expo-google-fonts/atkinson-hyperlegible/400Regular";
import { AtkinsonHyperlegible_400Regular_Italic } from "@expo-google-fonts/atkinson-hyperlegible/400Regular_Italic";
import { AtkinsonHyperlegible_700Bold } from "@expo-google-fonts/atkinson-hyperlegible/700Bold";
import { Newsreader_500Medium } from "@expo-google-fonts/newsreader/500Medium";
import { Newsreader_600SemiBold } from "@expo-google-fonts/newsreader/600SemiBold";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { SplashScreen, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ErrorApi } from "@/logica/api";
import { ProveedorSesion, useSesion } from "@/sesion";
import { letra, useTema } from "@/tema";

SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Las rutas protegidas solo existen con sesión; sin ella, «Entrar». «Servidor» está siempre (para poder configurarlo
 * antes de entrar). Expo Router redirige solo al cambiar la sesión (`Stack.Protected`).
 */
function Rutas() {
  const { usuario, cargando } = useSesion();
  const { color, oscuro } = useTema();
  useEffect(() => {
    if (!cargando) SplashScreen.hide();
  }, [cargando]);
  if (cargando) return null;
  return (
    <>
      <StatusBar style={oscuro ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: color.fondo },
          headerShadowVisible: false,
          headerTintColor: color.tinta,
          headerTitleStyle: { fontFamily: letra.titulo, fontSize: 20 },
          headerBackTitle: "Volver",
          contentStyle: { backgroundColor: color.fondo },
        }}
      >
        <Stack.Protected guard={!!usuario}>
          <Stack.Screen name="(app)" options={{ headerShown: false }} />
          <Stack.Screen name="sesion/[id]" options={{ title: "Sesión" }} />
          <Stack.Screen name="resumen/[id]" options={{ title: "Resumen" }} />
          <Stack.Screen name="repaso/[perfilId]" options={{ title: "Repaso" }} />
          <Stack.Screen name="cuenta" options={{ title: "Tu cuenta" }} />
        </Stack.Protected>
        <Stack.Protected guard={!usuario}>
          <Stack.Screen name="entrar" options={{ headerShown: false }} />
          <Stack.Screen name="registro" options={{ title: "Crear cuenta" }} />
        </Stack.Protected>
        <Stack.Screen name="servidor" options={{ title: "Servidor", presentation: "modal" }} />
      </Stack>
    </>
  );
}

export default function Raiz() {
  const [fuentes, errorFuentes] = useFonts({
    AtkinsonHyperlegible_400Regular,
    AtkinsonHyperlegible_400Regular_Italic,
    AtkinsonHyperlegible_700Bold,
    Newsreader_500Medium,
    Newsreader_600SemiBold,
  });
  const [cliente] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            // Un error que no se arregla solo (4xx: sin sesión, no encontrado…) no se repite.
            retry: (intentos, error) => !(error instanceof ErrorApi && error.estado >= 400 && error.estado < 500) && intentos < 2,
          },
        },
      }),
  );
  // Sin las fuentes (p. ej. sin espacio), se sigue con las del sistema.
  if (!fuentes && !errorFuentes) return null;
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={cliente}>
        <ProveedorSesion>
          <Rutas />
        </ProveedorSesion>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
