/**
 * Texto del tutor: el subconjunto seguro de Markdown del núcleo (`@nucleo/markdown`: encabezados, listas y plegables)
 * y el énfasis (`@nucleo/enfasis`). Siempre componentes de React Native a partir de esos bloques: nunca se interpreta
 * HTML ni se abre nada.
 */
import { partirEnfasis, type Segmento } from "@nucleo/enfasis";
import { type Bloque, partirBloques } from "@nucleo/markdown";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { Fragment, useState } from "react";
import { Pressable, Text, type TextStyle, View } from "react-native";
import { esp, letra, PULSABLE, tam, useTema } from "@/tema";

function Segmentos({ segmentos, estilo }: { segmentos: Segmento[]; estilo?: TextStyle }) {
  return (
    <>
      {segmentos.map((s, i) => {
        if (s.tipo === "texto") return <Fragment key={i}>{s.texto}</Fragment>;
        const propio: TextStyle = s.tipo === "negrita" ? { fontFamily: letra.negrita } : { fontFamily: letra.cursiva, fontStyle: "italic" };
        return (
          <Text key={i} style={[estilo, propio]}>
            <Segmentos segmentos={s.hijos} estilo={{ ...estilo, ...propio }} />
          </Text>
        );
      })}
    </>
  );
}

/** Una línea con énfasis. */
export function Enfasis({ texto, estilo }: { texto: string; estilo?: TextStyle }) {
  return (
    <Text style={estilo}>
      <Segmentos segmentos={partirEnfasis(texto)} estilo={estilo} />
    </Text>
  );
}

function Plegable({ resumen, bloques, estilo }: { resumen: string; bloques: Bloque[]; estilo: TextStyle }) {
  const [abierto, setAbierto] = useState(false);
  const { color } = useTema();
  const Icono = abierto ? ChevronDown : ChevronRight;
  return (
    <View style={{ gap: esp.s }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: abierto }}
        accessibilityLabel={resumen}
        onPress={() => setAbierto((a) => !a)}
        style={{ flexDirection: "row", alignItems: "center", gap: esp.xs, minHeight: PULSABLE }}
      >
        <Icono size={20} color={color.acentoTinta} />
        <Text style={{ color: color.acentoTinta, fontFamily: letra.negrita, fontSize: tam.cuerpo }}>{resumen}</Text>
      </Pressable>
      {abierto && <Bloques bloques={bloques} estilo={estilo} />}
    </View>
  );
}

function Bloques({ bloques, estilo }: { bloques: Bloque[]; estilo: TextStyle }) {
  const { color } = useTema();
  return (
    <View style={{ gap: esp.s }}>
      {bloques.map((bloque, i) => {
        switch (bloque.tipo) {
          case "parrafo":
            return <Enfasis key={i} texto={bloque.texto} estilo={estilo} />;
          case "titulo": {
            const tamano = bloque.nivel <= 2 ? tam.titulo : tam.subtitulo;
            return (
              <Text key={i} accessibilityRole="header" style={{ color: color.tinta, fontFamily: letra.titulo, fontSize: tamano, lineHeight: Math.round(tamano * 1.25), marginTop: i ? esp.s : 0 }}>
                {bloque.texto}
              </Text>
            );
          }
          case "lista":
            return (
              <View key={i} style={{ gap: esp.xs }} accessibilityRole="list">
                {bloque.elementos.map((elemento, j) => (
                  <View key={j} style={{ flexDirection: "row", gap: esp.s }}>
                    <Text style={[estilo, { minWidth: 18 }]}>{bloque.ordenada ? `${bloque.inicio + j}.` : "•"}</Text>
                    <View style={{ flex: 1 }}>
                      <Enfasis texto={elemento} estilo={estilo} />
                    </View>
                  </View>
                ))}
              </View>
            );
          case "plegable":
            return <Plegable key={i} resumen={bloque.resumen} bloques={bloque.bloques} estilo={estilo} />;
        }
      })}
    </View>
  );
}

export function TextoRico({ texto, colorTexto }: { texto: string; colorTexto?: string }) {
  const { color } = useTema();
  const estilo: TextStyle = { color: colorTexto ?? color.tinta, fontFamily: letra.texto, fontSize: tam.cuerpo, lineHeight: 25 };
  return <Bloques bloques={partirBloques(texto)} estilo={estilo} />;
}
