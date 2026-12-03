# LTECH: tutor de idiomas con IA

Un tutor personal que hace una sesión diaria de conversación contigo, evalúa tu nivel MCER por destreza, sigue
tus errores recurrentes hasta que los superas y convierte las expresiones nuevas en tarjetas de repaso espaciado
(FSRS).

- **Inglés** en modo `perfeccionamiento`: fluidez casi nativa, sonar natural, inglés profesional y técnico
  (ciberseguridad, automatización, programación, entrevistas de trabajo).
- **Italiano, francés y alemán** `desde_cero`: currículo por niveles MCER, con las explicaciones en español al
  principio y cada vez más en el idioma meta según subes de nivel.

Añadir un idioma es añadir datos, no código: un JSON con sus categorías de error y su currículo.

> English: [README.md](README.md).

## Capturas

Datos de demostración de una cuenta ficticia, con el proveedor de IA falso (respuestas fijas).

<p>
  <img src="docs/capturas/conversacion.png" width="49%" alt="Sesión de conversación en inglés: las respuestas del tutor llegan por streaming y una corrige un error recurrente">
  <img src="docs/capturas/leccion-oscuro.png" width="49%" alt="Lección del día de italiano en modo oscuro: título, objetivo, explicación y ejemplos">
</p>
<p>
  <img src="docs/capturas/resumen.png" width="49%" alt="Resumen de la sesión: lo que has hecho bien, los errores con su corrección y las expresiones nuevas que pasan a tarjetas">
  <img src="docs/capturas/progreso.png" width="49%" alt="Panel de progreso: racha de días, calendario de actividad de 90 días y nivel MCER por destreza en el tiempo">
</p>
<p>
  <img src="docs/capturas/repaso-movil.png" width="24%" alt="Repaso de una tarjeta en el móvil: la expresión, su traducción y los cuatro botones de FSRS con su intervalo">
  <img src="docs/capturas/inicio-movil-oscuro.png" width="24%" alt="Inicio en el móvil en modo oscuro: el perfil de inglés con su nivel y la sesión de hoy">
</p>

Hay más en [`docs/capturas/`](docs/capturas/) (inicio y administración); `node scripts/capturas.mjs` las vuelve a
generar todas.

## Puesta en marcha

Necesitas Docker con Compose y Node 24 (solo para los scripts de ayuda).

```powershell
node scripts/preparar-env.mjs     # crea .env con secretos aleatorios (guarda CLAVE_CIFRADO en un sitio seguro)
docker compose up --build -d
```

Abre <http://localhost:3300>, crea tu cuenta (la primera es la del admin; después, solo se entra con una
invitación que se crea en `/admin`) y empieza la evaluación inicial de inglés. Por defecto `IA_PROVEEDOR=falso` (respuestas fijas) para probar todo el flujo sin
clave. Para usar Claude, en `.env`:

```
IA_PROVEEDOR=anthropic
ANTHROPIC_API_KEY=sk-ant-...
```

y vuelve a ejecutar `docker compose up -d`. Con un modelo local: `IA_PROVEEDOR=ollama`, `OLLAMA_MODELO=<modelo>`,
`docker compose --profile ollama up -d` y `docker compose exec ollama ollama pull <modelo>`.

**Comprueba el proveedor de IA real en un minuto** antes de la primera sesión: una llamada de conversación en
streaming y una salida estructurada (el esquema real de la evaluación) por el mismo adaptador de la API, con el modelo
que respondió, la latencia y los tokens. Con Anthropic cuesta céntimos (dos respuestas cortas con esfuerzo `low`); si
falla, enseña el error tal cual lo devolvió el proveedor.

```powershell
node scripts/probar-ia.mjs                       # en este equipo (antes, npm ci en api/); lee el entorno y .env
node scripts/probar-ia.mjs --docker              # dentro del contenedor api en marcha, con su misma configuración
node scripts/probar-ia.mjs --todos-los-esquemas  # además, los otros cuatro esquemas (una llamada por esquema)
```

Elige Ollama con `IA_PROVEEDOR=ollama` (fuera de Docker, `OLLAMA_URL=http://localhost:11434`); si no, Anthropic si
está `ANTHROPIC_API_KEY`.

**Voz** (dictado con faster-whisper y lectura en voz alta con Piper, todo en local y sin internet):

```powershell
docker compose --profile voz up -d --build   # construye la imagen de voz (~1,3 GB con los modelos)
```

El chat enseña el micrófono en cuanto el servicio de voz responde (`GET /api/capacidades`). Los navegadores solo
dejan usar el micrófono en `localhost` o con HTTPS. Ver [ADR 0011](docs/decisiones/0011-servicio-de-voz.md) y
[ADR 0013](docs/decisiones/0013-integracion-de-la-voz.md). Sin el perfil `voz`, la API dice que no hay voz y el chat
es solo de texto; `VOZ_URL=` (vacía) en `.env` la apaga del todo.

**App móvil** (Expo): cómo arrancarla contra tu stack local con Expo Go o un build de desarrollo, en
[movil/README.md](movil/README.md). Con el perfil `voz` en marcha, la app también enseña el micrófono y «Escuchar».

## Cómo funciona una sesión

1. **Antes**: la API arma el contexto del tutor (nivel, errores activos más frecuentes, vocabulario que toca
   repasar y unidad del currículo).
2. **Durante**: conversación por turnos, en streaming (SSE). El tutor no corta la fluidez por fallos menores,
   pero corrige al momento los repetidos y los que cambian el sentido.
3. **Después**: una segunda llamada analiza la transcripción y devuelve JSON validado con un esquema: errores
   (con una clave de patrón estable), expresiones nuevas, puntos fuertes, resumen y tarea para mañana. Los errores
   repetidos suben su contador; los que llevan 5 sesiones analizadas sin aparecer pasan a `superado`; las
   expresiones nuevas se convierten en tarjetas.
4. **Evaluación**: prueba de nivel adaptativa por escrito al crear el perfil y una **reevaluación cada 30 días**
   (configurable; se puede posponer una semana o hacer antes) que parte de tus niveles anteriores y enseña qué ha
   cambiado en cada destreza, con ejemplos. La comprensión oral queda pendiente; la expresión oral solo se estima si
   contestas por voz.
5. **Voz (opcional)**: dictas en vez de escribir; el texto aparece en la caja, editable, con las palabras que el
   reconocimiento entendió con poca confianza marcadas, y el análisis añade notas prudentes de pronunciación. Cada
   mensaje del tutor tiene «Escuchar», y «Leer respuestas en voz alta» lee cada respuesta nueva. El audio no se guarda.

## Desarrollo y pruebas

```powershell
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch   # recarga al guardar
node scripts/ci.mjs                 # lint, tipos y pruebas de todas las carpetas
node scripts/ci.mjs --api-db        # además, pruebas de la API contra un PostgreSQL desechable
node scripts/prueba-humo.mjs URL    # de principio a fin (evaluación, chat, lección, repaso, progreso) contra un stack desechable
node scripts/e2e.mjs                # en el navegador (Playwright): recorrido completo, 375 px y axe, en un stack desechable
node scripts/capturas.mjs           # capturas del README (docs/capturas/) con datos de demostración, en otro stack desechable
```

`node scripts/e2e.mjs` necesita Docker: construye y levanta su propio stack (proyecto `ltech-e2e`, web en el puerto
3303, `IA_PROVEEDOR=falso`, sin voz, secretos aleatorios en un archivo temporal), corre las pruebas de
[`e2e/`](e2e/) y lo borra todo al terminar (contenedores, volúmenes e imágenes). Tarda unos minutos, así que no va en
`ci.mjs`; en GitHub Actions es un trabajo aparte (`e2e`) que sube el informe de Playwright si falla.
`node scripts/capturas.mjs` usa el mismo código del stack desechable (proyecto `ltech-capturas`, puerto 3304): crea
por la API una cuenta ficticia (inglés con evaluación y reevaluación, conversaciones sobre trabajo de ciberseguridad,
errores y tarjetas repasadas; italiano con lecciones), reparte las fechas por las últimas cinco semanas en esa base de
datos desechable para que los gráficos tengan historia y guarda las capturas.

Mapa del proyecto: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) · Contrato de la API: [docs/API.md](docs/API.md) ·
Decisiones: [docs/decisiones/](docs/decisiones/) · Seguridad y privacidad: [SECURITY.md](SECURITY.md).

## Fases

1. **MVP (hecho)**: monorepo, Docker Compose, autenticación, modelo de datos completo, sesión por texto,
   evaluación inicial, análisis posterior, registro de errores y datos semilla de los 4 idiomas.
   - **Adelanto de la fase 3 (hecho)**: repaso de tarjetas, una a una (Otra vez / Difícil / Bien / Fácil, teclas
     1–4, con el intervalo que daría FSRS en cada botón), y la lista del vocabulario con búsqueda.
   - **Adelanto de la fase 3 (hecho)**: la lección del día. En los idiomas `desde_cero`, la sesión de hoy es una
     lección de la unidad actual del currículo (explicación, ejemplos, ejercicios con las soluciones plegadas y un
     diálogo) seguida de práctica guiada; el análisis decide si se cumplieron los objetivos y pasa a la siguiente
     unidad. En inglés, las unidades eligen el registro que se practica.
2. Voz (faster-whisper + Piper) y app móvil (Expo) con la sesión diaria y recordatorio.
   - **Voz (hecho)**: un servicio local aparte (`voz/`, ADR 0011) y su integración en el chat de la web (ADR 0013):
     dictado con la transcripción editable y las palabras dudosas marcadas, notas prudentes de pronunciación en el
     análisis, y «Escuchar» / «Leer respuestas en voz alta» en los mensajes del tutor. La app móvil tiene la misma
     voz (ADR 0018): graba M4A/AAC con `expo-audio`, pide el micrófono solo después de explicar para qué y borra del
     teléfono cada grabación y cada audio en cuanto se ha enviado o ha sonado.
   - **App móvil (hecho)**: Expo SDK 58 (`movil/`). Inicio con el nivel, la racha, «Sesión de hoy» y los repasos
     pendientes de cada idioma; la sesión de texto con el tutor en streaming (SSE con `expo/fetch`), reenviar tras un
     fallo y el resumen al terminar; el repaso FSRS con botones grandes; y un recordatorio diario **local** a la hora
     que elijas, con la tarea de tu última sesión. La sesión es un token `Bearer` guardado en el almacén cifrado del
     teléfono, con su tipo, y sin comprobación de `Origin` solo cuando no hay cookies (sin credenciales ambientales
     no hay CSRF): ADR 0014.
3. Currículo completo de italiano, francés y alemán y panel de progreso.
   - **Currículo A1–C1 de italiano, francés y alemán (hecho)**: diez unidades por nivel en cada idioma, con sus
     objetivos; en B2, congiuntivo y periodo ipotetico, subjonctif y concordance des temps, Konjunktiv I y II, pasiva
     y estilo nominal, más argumentar, negociar, prensa, registro formal y modismos; en C1, matizar y atenuar,
     subordinación compleja, énfasis y retórica, resumir y mediar, escritura académica y profesional, entrevistas de
     trabajo, informes de incidentes, decisiones técnicas, lenguaje figurado y variedades regionales. Inglés tiene
     registros de B2 y C1. Falta C2 en italiano, francés y alemán.
   - **Panel de progreso (hecho)**: racha de días (actual y máxima, contada en tu zona horaria), mapa de actividad
     de 90 días, nivel por destreza en el tiempo (escalón A1–C2), errores activos y superados por semana, categorías
     más frecuentes y tarjetas por estado de FSRS con la tasa de acierto. Gráficos en SVG propio (sin librerías de
     gráficos), paleta comprobada para daltonismo en modo claro y oscuro, tooltips que también funcionan con el
     teclado y una tabla con los datos de cada gráfico. Todas las cifras salen de SQL sobre columnas en claro: no se
     descifra nada para contar.
4. Reevaluación mensual y preparación para varios usuarios (en curso: faltan las invitaciones y el registro abierto).
   - **Reevaluación mensual (hecho)**: a los 30 días de la última evaluación (`REEVALUACION_DIAS`), la sesión de hoy
     pasa a ser la reevaluación, con un aviso «Empezar» / «Recordármelo en una semana» en la web y en la app (también
     se puede hacer antes). El examinador parte de tus niveles anteriores; el resultado compara cada destreza antes →
     ahora (sube / se mantiene / baja, con flechas y palabras, no solo color) con un comentario cifrado que cita la
     prueba, y el panel de progreso distingue las reevaluaciones de la inicial. Borrar una reevaluación devuelve los
     niveles de antes: ADR 0015.
   - **Varios usuarios (hecho)**: altas solo por invitación. El admin crea enlaces de un solo uso que caducan
     (opcionalmente atados a un correo; solo se guarda su SHA-256) desde `/admin` o la consola
     (`node scripts/crear-invitacion.mjs`), y ve quién tiene cuenta, desde cuándo y cuándo la usó por última vez,
     nunca su contenido. `TOKEN_PRIMERA_CUENTA` (opcional) protege la primera cuenta, la del admin. Cada persona puede
     cambiar su contraseña (se cierran sus otras sesiones de la web y la app), **descargar todos sus datos** en un JSON
     descifrado y escrito por partes y **borrar su cuenta** con todo lo suyo, al instante (derechos de acceso,
     portabilidad y supresión del RGPD). Las pruebas de integración recorren todos los endpoints con la cookie y el
     `Bearer` de otra cuenta, también la del admin: ADR 0016.

## Licencia

Propietaria, todos los derechos reservados. Ver [LICENSE](LICENSE).
