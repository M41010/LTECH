import { Tabs } from "expo-router";
import { Settings, Sun } from "lucide-react-native";
import { letra, useTema } from "@/tema";

/** Dos pestañas: «Hoy» (los idiomas y lo que toca) y «Ajustes» (recordatorio y cuenta). */
export default function Pestanas() {
  const { color } = useTema();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.acentoTinta,
        tabBarInactiveTintColor: color.tintaSuave,
        tabBarLabelStyle: { fontFamily: letra.negrita, fontSize: 13 },
        tabBarStyle: { backgroundColor: color.superficie, borderTopColor: color.linea, minHeight: 60 },
        sceneStyle: { backgroundColor: color.fondo },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Hoy", tabBarIcon: ({ color: c, size }) => <Sun color={c} size={size} /> }} />
      <Tabs.Screen name="ajustes" options={{ title: "Ajustes", tabBarIcon: ({ color: c, size }) => <Settings color={c} size={size} /> }} />
    </Tabs>
  );
}
