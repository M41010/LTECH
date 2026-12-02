/**
 * Proveedor de IA falso: determinista, sin red ni coste (`IA_PROVEEDOR=falso`). Sirve para las pruebas y para
 * usar la aplicación sin clave: responde en el idioma de la sesión con frases creíbles, devuelve un análisis
 * válido con un par de errores y de expresiones, un resultado de evaluación válido, una lección corta de saludos
 * (sea cual sea la unidad) y un análisis de lección que da los objetivos por cumplidos.
 *
 * El idioma se deduce del propio prompt (todos los prompts nombran el idioma: «tutor personal de inglés»…).
 * Para las salidas estructuradas se prueba cada respuesta prefabricada contra el esquema pedido y se devuelve
 * la que valida: así no hace falta que el proveedor sepa qué uso tiene cada llamada.
 */
import {
  errorIA,
  IAAbortada,
  MENSAJES_IA,
  type PeticionConversacion,
  type PeticionEstructurada,
  type ProveedorIA,
  type ResultadoConversacion,
  type ResultadoEstructurado,
  type Tokens,
} from "./proveedor.js";

export const MODELO_FALSO = "falso";

type Frases = {
  saludo: string;
  respuestas: string[];
  errores: { gramatica: [string, string]; vocabulario: [string, string] };
  expresiones: { expresion: string; traduccion: string; ejemplo: string }[];
};

const FRASES: Record<string, Frases> = {
  en: {
    saludo: "Hi! Great to see you again. How has your day been so far? Tell me one thing that went well.",
    respuestas: [
      "That sounds really interesting. What made you decide to do that?",
      "I see what you mean. How did the rest of the team react?",
      "(Small fix: \"I've been working here since 2019\", not \"I work here since 2019\".) So what's the hardest part of your job?",
      "Nice! If you could change one thing about it, what would it be?",
    ],
    errores: {
      gramatica: ["I work here since 2019.", "I've been working here since 2019."],
      vocabulario: ["I'm actually working on a new project.", "I'm currently working on a new project."],
    },
    expresiones: [
      { expresion: "to roll out", traduccion: "desplegar, implantar", ejemplo: "We're rolling out the new version next week." },
      { expresion: "to look into", traduccion: "investigar, estudiar", ejemplo: "I'll look into the incident this afternoon." },
    ],
  },
  it: {
    saludo: "Ciao! Che piacere rivederti. Com'è andata la giornata finora?",
    respuestas: [
      "Interessante! E poi cosa hai fatto?",
      "Capisco. Ti è piaciuto?",
      "(Piccola correzione: «sono andato», non «ho andato».) E con chi eri?",
      "Bene! Cosa farai domani?",
    ],
    errores: {
      gramatica: ["Ieri ho andato al mercato.", "Ieri sono andato al mercato."],
      vocabulario: ["Ho preso un caffè molto caldo e grande.", "Ho preso un caffè lungo."],
    },
    expresiones: [
      { expresion: "fare una passeggiata", traduccion: "dar un paseo", ejemplo: "Dopo cena facciamo una passeggiata." },
      { expresion: "avere voglia di", traduccion: "tener ganas de", ejemplo: "Ho voglia di un gelato." },
    ],
  },
  fr: {
    saludo: "Bonjour ! Ravi de te revoir. Comment s'est passée ta journée ?",
    respuestas: [
      "C'est intéressant ! Et ensuite, qu'est-ce que tu as fait ?",
      "Je vois. Ça t'a plu ?",
      "(Petite correction : « je suis allé », pas « j'ai allé ».) Et tu étais avec qui ?",
      "Très bien ! Qu'est-ce que tu vas faire demain ?",
    ],
    errores: {
      gramatica: ["Hier j'ai allé au marché.", "Hier je suis allé au marché."],
      vocabulario: ["Je suis très constipé aujourd'hui.", "Je suis très enrhumé aujourd'hui."],
    },
    expresiones: [
      { expresion: "avoir envie de", traduccion: "tener ganas de", ejemplo: "J'ai envie d'une glace." },
      { expresion: "faire une promenade", traduccion: "dar un paseo", ejemplo: "On fait une promenade après le dîner ?" },
    ],
  },
  de: {
    saludo: "Hallo! Schön, dich wiederzusehen. Wie war dein Tag bis jetzt?",
    respuestas: [
      "Das klingt interessant! Und was hast du danach gemacht?",
      "Verstehe. Hat es dir gefallen?",
      "(Kleine Korrektur: „Ich bin gegangen“, nicht „Ich habe gegangen“.) Und mit wem warst du dort?",
      "Super! Was machst du morgen?",
    ],
    errores: {
      gramatica: ["Gestern ich habe gegangen ins Kino.", "Gestern bin ich ins Kino gegangen."],
      vocabulario: ["Ich bekomme ein Kaffee.", "Ich hätte gern einen Kaffee."],
    },
    expresiones: [
      { expresion: "Lust haben auf", traduccion: "tener ganas de", ejemplo: "Ich habe Lust auf ein Eis." },
      { expresion: "einen Spaziergang machen", traduccion: "dar un paseo", ejemplo: "Nach dem Essen machen wir einen Spaziergang." },
    ],
  },
};

type LeccionFalsa = {
  ejemplos: [string, string][];
  ejercicios: [string, string][];
  dialogo: [string, string][];
};

/** Una lección corta de saludos y presentaciones por idioma: la misma sea cual sea la unidad. */
const LECCIONES: Record<string, LeccionFalsa> = {
  en: {
    ejemplos: [
      ["Hi, I'm Ana. I work in IT security.", "Hola, soy Ana. Trabajo en seguridad informática."],
      ["Nice to meet you. Where are you based?", "Encantada. ¿Dónde vives / trabajas?"],
      ["I've been living in Dublin since 2023.", "Vivo en Dublín desde 2023."],
    ],
    ejercicios: [
      ["Completa: «Nice to ___ you.»", "Nice to meet you."],
      ["Elige: «I live here since 2020» o «I've lived here since 2020».", "I've lived here since 2020."],
      ["Preséntate en una frase: nombre y trabajo.", "Hi, I'm Manuel and I work as a developer."],
      ["Pregunta a alguien de dónde es.", "Where are you from?"],
    ],
    dialogo: [
      ["Colleague", "Hi! I don't think we've met. I'm Sarah."],
      ["Tú", "Hi Sarah, I'm Manuel. I've just joined the security team."],
      ["Colleague", "Welcome! Where are you from?"],
      ["Tú", "I'm from Spain, but I've been living here for a year."],
    ],
  },
  it: {
    ejemplos: [
      ["Ciao, mi chiamo Ana. Sono spagnola.", "Hola, me llamo Ana. Soy española."],
      ["Buongiorno, come sta?", "Buenos días, ¿cómo está (usted)?"],
      ["Piacere! Di dove sei?", "¡Encantado! ¿De dónde eres?"],
    ],
    ejercicios: [
      ["Completa: «Io ___ Manuel» (chiamarsi).", "Io mi chiamo Manuel."],
      ["Completa con essere: «Tu ___ italiano?»", "Tu sei italiano?"],
      ["Elige el saludo formal: «Ciao» o «Buongiorno».", "Buongiorno."],
      ["Preséntate: nombre, nacionalidad y ciudad.", "Mi chiamo Manuel, sono spagnolo e abito a Madrid."],
    ],
    dialogo: [
      ["Giulia", "Ciao! Mi chiamo Giulia. E tu?"],
      ["Tú", "Ciao Giulia, mi chiamo Manuel."],
      ["Giulia", "Piacere! Di dove sei?"],
      ["Tú", "Sono spagnolo, di Madrid."],
    ],
  },
  fr: {
    ejemplos: [
      ["Bonjour, je m'appelle Ana. Je suis espagnole.", "Buenos días, me llamo Ana. Soy española."],
      ["Enchanté ! Tu viens d'où ?", "¡Encantado! ¿De dónde eres?"],
      ["Comment allez-vous ?", "¿Cómo está (usted)?"],
    ],
    ejercicios: [
      ["Completa: «Je ___ Manuel» (s'appeler).", "Je m'appelle Manuel."],
      ["Completa con être: «Tu ___ français ?»", "Tu es français ?"],
      ["Elige el saludo formal: «Salut» o «Bonjour».", "Bonjour."],
      ["Preséntate: nombre, nacionalidad y ciudad.", "Je m'appelle Manuel, je suis espagnol et j'habite à Madrid."],
    ],
    dialogo: [
      ["Claire", "Bonjour ! Je m'appelle Claire. Et toi ?"],
      ["Tú", "Bonjour Claire, je m'appelle Manuel."],
      ["Claire", "Enchantée ! Tu viens d'où ?"],
      ["Tú", "Je suis espagnol, de Madrid."],
    ],
  },
  de: {
    ejemplos: [
      ["Hallo, ich heiße Ana. Ich komme aus Spanien.", "Hola, me llamo Ana. Soy de España."],
      ["Guten Tag, wie geht es Ihnen?", "Buenos días, ¿cómo está (usted)?"],
      ["Freut mich! Woher kommst du?", "¡Encantado! ¿De dónde eres?"],
    ],
    ejercicios: [
      ["Completa: «Ich ___ Manuel» (heißen).", "Ich heiße Manuel."],
      ["Completa con sein: «Du ___ Deutscher?»", "Du bist Deutscher?"],
      ["Elige el saludo formal: «Hallo» o «Guten Tag».", "Guten Tag."],
      ["Preséntate: nombre, país y ciudad.", "Ich heiße Manuel, ich komme aus Spanien und wohne in Madrid."],
    ],
    dialogo: [
      ["Jonas", "Hallo! Ich heiße Jonas. Und du?"],
      ["Tú", "Hallo Jonas, ich heiße Manuel."],
      ["Jonas", "Freut mich! Woher kommst du?"],
      ["Tú", "Ich komme aus Spanien, aus Madrid."],
    ],
  },
};

/** Nombres de los idiomas tal como aparecen en los prompts (de `datos/idiomas`, en minúsculas). */
const NOMBRES: [RegExp, string][] = [
  [/\bingl[eé]s\b/i, "en"],
  [/\bitaliano\b/i, "it"],
  [/\bfranc[eé]s\b/i, "fr"],
  [/\balem[aá]n\b/i, "de"],
];

/** Código del idioma que aparece antes en el texto; inglés si no se reconoce ninguno. */
export function idiomaDelTexto(texto: string): string {
  let mejor: { codigo: string; posicion: number } | undefined;
  for (const [patron, codigo] of NOMBRES) {
    const posicion = texto.search(patron);
    if (posicion !== -1 && (!mejor || posicion < mejor.posicion)) mejor = { codigo, posicion };
  }
  return mejor?.codigo ?? "en";
}

const frasesDe = (codigo: string): Frases => FRASES[codigo] ?? (FRASES.en as Frases);
const leccionDe = (codigo: string): LeccionFalsa => LECCIONES[codigo] ?? (LECCIONES.en as LeccionFalsa);

/** Unos 4 caracteres por token: suficiente para que los contadores tengan valores creíbles. */
const tokensAprox = (texto: string): number => Math.max(1, Math.ceil(texto.length / 4));

/** Las respuestas prefabricadas para un prompt estructurado: análisis, evaluación, lección y análisis de lección. */
export function candidatosEstructurados(prompt: string): unknown[] {
  const codigo = idiomaDelTexto(prompt);
  const f = frasesDe(codigo);
  const clave = (resto: string) => `${codigo}.${resto}`;
  // `nuevo: false` si la clave ya aparece en la lista de errores activos del prompt.
  const error = (resto: string, categoria: string, [dicho, correccion]: [string, string], explicacion: string, gravedad: string) => ({
    clavePatron: clave(resto),
    categoria,
    dicho,
    correccion,
    explicacion,
    gravedad,
    nuevo: !prompt.includes(clave(resto)),
  });
  // Voz (analisis/v3, evaluacion/v2.resultado): una nota prudente con la primera palabra dudosa, si la hay, y la
  // expresión oral solo si hubo intervenciones por voz.
  const dudosa = /<pronunciacion_dudosa>\n- Intervención por voz n\.º \d+: «([^»]+)»/.exec(prompt)?.[1];
  const hayVoz = /\b[1-9]\d* de \d+ intervenciones del alumno fueron por voz/.test(prompt);
  const analisis = {
    pronunciacion: dudosa ? [`Puede que «${dudosa}» no se entendiera del todo bien: repítela despacio un par de veces.`] : [],
    resumen:
      "Habéis hablado de tu día y de tu trabajo. Te has expresado con soltura y has mantenido la conversación sin " +
      "atascarte. Sigue costándote elegir el tiempo verbal en acciones que empezaron en el pasado y continúan.",
    tareaManana: "Escribe cinco frases sobre cosas que haces desde hace tiempo usando el tiempo verbal correcto.",
    puntosFuertes: ["Respuestas largas y bien hiladas.", "Buen uso de conectores para ordenar las ideas."],
    errores: [
      error("tiempo-verbal-accion-continuada", "gramatica", f.errores.gramatica,
        "Para algo que empezó en el pasado y sigue ahora no se usa el presente simple como en español.", "repetido"),
      error("eleccion-de-palabra", "vocabulario", f.errores.vocabulario,
        "Esta palabra se parece a la española pero no significa lo mismo aquí; usa la alternativa propuesta.", "cambia_sentido"),
    ],
    expresionesNuevas: f.expresiones,
  };
  const evaluacion = {
    niveles: { comprension_oral: null, expresion_oral: hayVoz ? "B1" : null, lectura: "B2", escritura: "B1", gramatica: "B1", vocabulario: "B2" },
    justificacion:
      "Entiende sin problema los textos y las preguntas (lectura B2). Escribe con frases completas y conectores " +
      "básicos, aunque con errores de tiempos verbales (escritura y gramática B1). Usa un vocabulario variado y " +
      "preciso en temas de trabajo (vocabulario B2). Pocas muestras de registro formal: estimación prudente.",
  };
  const l = leccionDe(codigo);
  const leccion = {
    titulo: "Saludos y presentaciones",
    objetivo: "Saludar, presentarte y preguntar a otra persona cómo se llama y de dónde es.",
    explicacion:
      "Para presentarte basta con dos piezas: **cómo te llamas** y **de dónde eres**.\n\n" +
      "- El saludo cambia con la situación: uno informal con amigos y uno *formal* con desconocidos.\n" +
      "- Pregunta siempre algo de vuelta: así sigue la conversación.",
    ejemplos: l.ejemplos.map(([texto, traduccion]) => ({ texto, traduccion })),
    ejercicios: l.ejercicios.map(([enunciado, solucion]) => ({ enunciado, solucion })),
    dialogo: l.dialogo.map(([quien, texto]) => ({ quien, texto })),
    conexionErrores: "Fíjate en el verbo de las presentaciones: es donde más se nota la interferencia del español.",
    propuesta: "Cuando quieras, contesta aquí a los ejercicios (uno a uno o todos juntos) y luego hacemos el diálogo.",
  };
  // Después del análisis normal: el de una lección también lo cumple (zod quita los campos de más), así que el
  // análisis de una conversación nunca llega a este.
  const analisisLeccion = {
    ...analisis,
    objetivosCumplidos: true,
    porQue:
      "Ha resuelto bien casi todos los ejercicios y en el diálogo se ha presentado sin ayuda, con nombre y " +
      "procedencia. Le queda pulir el tiempo verbal en lo que dura hasta ahora.",
  };
  // Una reevaluación (con `comentarioCambios`) solo encaja en su esquema: va al final para que la evaluación inicial
  // siga recibiendo la de arriba. Con niveles distintos para que la comparación tenga de todo: lectura sube,
  // escritura y gramática igual, vocabulario baja (si se parte de los de la evaluación de arriba).
  const reevaluacion = {
    niveles: { ...evaluacion.niveles, lectura: "C1", vocabulario: "B1" },
    justificacion:
      "Lee con soltura un texto de opinión y capta los matices (lectura C1). Escribe frases completas con algún " +
      "error de tiempos (escritura y gramática B1). Recurre a palabras generales donde antes era más preciso " +
      "(vocabulario B1).",
    comentarioCambios:
      "Has avanzado en lectura: entendiste el texto sobre teletrabajo y explicaste «a double-edged sword» sin " +
      "ayuda. La escritura y la gramática siguen igual: todavía escribes «I work here since 2019». En vocabulario " +
      "has bajado un poco: usaste «thing» y «do» donde antes elegías palabras más precisas, aunque una prueba corta " +
      "no lo refleja todo. Ahora te conviene trabajar el tiempo verbal de lo que dura hasta hoy.",
  };
  return [analisis, evaluacion, leccion, analisisLeccion, reevaluacion];
}

function comprobarSeñal(señal?: AbortSignal): void {
  if (señal?.aborted) throw new IAAbortada();
}

export type OpcionesFalso = {
  /** Pausa entre trozos, para ver el streaming en la web. 0 en las pruebas. */
  retardoMs?: number;
};

export function crearProveedorFalso({ retardoMs = 0 }: OpcionesFalso = {}): ProveedorIA {
  const esperar = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  return {
    nombre: "falso",

    async *conversar({ sistema, mensajes, señal }: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void> {
      comprobarSeñal(señal);
      const f = frasesDe(idiomaDelTexto(sistema));
      const turnosAlumno = mensajes.filter((m) => m.rol === "usuario").length;
      // El primer mensaje es la marca de inicio de sesión: el tutor saluda.
      const texto = turnosAlumno <= 1 ? f.saludo : (f.respuestas[(turnosAlumno - 2) % f.respuestas.length] ?? f.saludo);
      for (const trozo of texto.match(/\S+\s*/g) ?? [texto]) {
        await esperar(retardoMs);
        comprobarSeñal(señal);
        yield trozo;
      }
      const tokens: Tokens = { entrada: tokensAprox(sistema + mensajes.map((m) => m.contenido).join("")), salida: tokensAprox(texto) };
      return { texto, modelo: MODELO_FALSO, tokens };
    },

    async generarEstructurado<T>({ sistema, prompt, esquema, señal }: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>> {
      comprobarSeñal(señal);
      await esperar(retardoMs);
      for (const candidato of candidatosEstructurados(`${sistema ?? ""}\n${prompt}`)) {
        const resultado = esquema.safeParse(candidato);
        if (resultado.success) {
          return {
            datos: resultado.data,
            modelo: MODELO_FALSO,
            tokens: { entrada: tokensAprox(prompt), salida: tokensAprox(JSON.stringify(candidato)) },
          };
        }
      }
      throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
    },
  };
}
