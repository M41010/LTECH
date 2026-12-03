/**
 * Conexión con PostgreSQL y migraciones del esquema.
 *
 * Cada migración es `{ id: "NNN_nombre", sql }` y se aplica una sola vez, en orden, al arrancar. Una migración
 * fusionada en `main` no se modifica nunca: los cambios van en una nueva al final del array.
 */
import pg from "pg";

export type Pool = pg.Pool;
export type Cliente = pg.PoolClient;

/**
 * Cuánto se espera como mucho a que el pool dé una conexión (`connectionTimeoutMillis`). Es el plazo de los límites
 * (`MS_PLAZO_LIMITES`, ADR 0019): con el pool lleno, una petición recibe `503 base_de_datos_no_disponible` en vez de
 * esperar sin fin, y lo que ya no espera nadie no se queda en la cola ocupando una conexión al llegar su turno.
 */
export const MS_ESPERA_CONEXION = 3000;

/** El error de `pg` cuando se agota `MS_ESPERA_CONEXION` esperando una conexión del pool. */
export function esEsperaDeConexionAgotada(error: unknown): boolean {
  return error instanceof Error && /timeout exceeded when trying to connect/i.test(error.message);
}

export function crearPool(urlBaseDatos: string): Pool {
  return new pg.Pool({ connectionString: urlBaseDatos, max: 10, connectionTimeoutMillis: MS_ESPERA_CONEXION });
}

/** Clave del bloqueo consultivo de las migraciones: si arrancan dos copias de la API, una espera a la otra. */
const BLOQUEO_MIGRACIONES = 0x17ec4001;

export type Migracion = { id: string; sql: string };

export const MIGRATIONS: readonly Migracion[] = [
  {
    id: "001_modelo_inicial",
    sql: `
      -- ---- Cuentas y sesiones (ADR 0004) ----
      CREATE TABLE usuarios (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        correo text NOT NULL UNIQUE CHECK (correo = lower(btrim(correo)) AND correo <> ''),
        nombre text NOT NULL CHECK (btrim(nombre) <> ''),
        hash_contrasena text NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now()
      );

      -- Solo el SHA-256 (hex) del token: una copia de la base de datos no sirve para entrar.
      CREATE TABLE sesiones_auth (
        token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        usuario_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
        creada_en timestamptz NOT NULL DEFAULT now(),
        ultimo_uso timestamptz NOT NULL DEFAULT now(),
        caduca_en timestamptz NOT NULL
      );
      CREATE INDEX sesiones_auth_usuario ON sesiones_auth (usuario_id);
      CREATE INDEX sesiones_auth_caduca ON sesiones_auth (caduca_en);

      -- ---- Idiomas y currículo (ADR 0007: se rellenan desde api/datos/idiomas al arrancar) ----
      CREATE TABLE idiomas (
        codigo text PRIMARY KEY CHECK (codigo ~ '^[a-z]{2,3}$'),
        nombre text NOT NULL,
        nombre_nativo text NOT NULL,
        modo_por_defecto text NOT NULL CHECK (modo_por_defecto IN ('perfeccionamiento', 'desde_cero')),
        activo boolean NOT NULL DEFAULT true,
        config jsonb NOT NULL DEFAULT '{}',
        actualizado_en timestamptz NOT NULL DEFAULT now()
      );

      -- idioma_codigo NULL: categoría general, válida para todos los idiomas.
      CREATE TABLE categorias_error (
        id serial PRIMARY KEY,
        idioma_codigo text REFERENCES idiomas (codigo) ON DELETE CASCADE,
        clave text NOT NULL CHECK (clave ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
        nombre text NOT NULL,
        descripcion text NOT NULL,
        UNIQUE NULLS NOT DISTINCT (idioma_codigo, clave)
      );

      CREATE TABLE unidades_curriculo (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        idioma_codigo text NOT NULL REFERENCES idiomas (codigo) ON DELETE CASCADE,
        nivel text NOT NULL CHECK (nivel IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        orden integer NOT NULL CHECK (orden > 0),
        clave text NOT NULL CHECK (clave ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
        titulo text NOT NULL,
        objetivos jsonb NOT NULL DEFAULT '[]',
        contenido jsonb NOT NULL DEFAULT '{}',
        UNIQUE (idioma_codigo, clave)
      );
      CREATE INDEX unidades_curriculo_orden ON unidades_curriculo (idioma_codigo, orden);

      -- ---- Perfil de un usuario en un idioma ----
      CREATE TABLE perfiles_idioma (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        usuario_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
        idioma_codigo text NOT NULL REFERENCES idiomas (codigo) ON DELETE CASCADE,
        modo text NOT NULL CHECK (modo IN ('perfeccionamiento', 'desde_cero')),
        nivel_comprension_oral text CHECK (nivel_comprension_oral IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        nivel_expresion_oral text CHECK (nivel_expresion_oral IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        nivel_lectura text CHECK (nivel_lectura IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        nivel_escritura text CHECK (nivel_escritura IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        nivel_gramatica text CHECK (nivel_gramatica IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        nivel_vocabulario text CHECK (nivel_vocabulario IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
        unidad_actual_id uuid REFERENCES unidades_curriculo (id) ON DELETE SET NULL,
        fecha_ultima_evaluacion timestamptz,
        creado_en timestamptz NOT NULL DEFAULT now(),
        UNIQUE (usuario_id, idioma_codigo)
      );

      -- ---- Sesiones con el tutor (el texto personal va cifrado: ADR 0003) ----
      CREATE TABLE sesiones (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        perfil_id uuid NOT NULL REFERENCES perfiles_idioma (id) ON DELETE CASCADE,
        tipo text NOT NULL CHECK (tipo IN ('conversacion', 'evaluacion', 'leccion')),
        estado text NOT NULL DEFAULT 'en_curso' CHECK (estado IN ('en_curso', 'finalizada', 'analizada', 'fallida')),
        iniciada_en timestamptz NOT NULL DEFAULT now(),
        finalizada_en timestamptz,
        duracion_segundos integer CHECK (duracion_segundos >= 0),
        resumen text,
        tarea_manana text,
        unidad_id uuid REFERENCES unidades_curriculo (id) ON DELETE SET NULL,
        modelo text,
        version_prompt text
      );
      CREATE INDEX sesiones_perfil_iniciada ON sesiones (perfil_id, iniciada_en DESC);

      CREATE TABLE mensajes_sesion (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sesion_id uuid NOT NULL REFERENCES sesiones (id) ON DELETE CASCADE,
        orden integer NOT NULL CHECK (orden >= 0),
        rol text NOT NULL CHECK (rol IN ('usuario', 'tutor')),
        contenido text NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        UNIQUE (sesion_id, orden)
      );

      -- datos: el JSON del análisis, cifrado.
      CREATE TABLE analisis_sesion (
        sesion_id uuid PRIMARY KEY REFERENCES sesiones (id) ON DELETE CASCADE,
        datos text NOT NULL,
        modelo text NOT NULL,
        version_prompt text NOT NULL,
        tokens_entrada integer CHECK (tokens_entrada >= 0),
        tokens_salida integer CHECK (tokens_salida >= 0),
        creado_en timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE evaluaciones (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        perfil_id uuid NOT NULL REFERENCES perfiles_idioma (id) ON DELETE CASCADE,
        sesion_id uuid REFERENCES sesiones (id) ON DELETE SET NULL,
        tipo text NOT NULL CHECK (tipo IN ('inicial', 'reevaluacion')),
        niveles jsonb NOT NULL,
        justificacion text NOT NULL,
        modelo text NOT NULL,
        version_prompt text NOT NULL,
        creada_en timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX evaluaciones_perfil ON evaluaciones (perfil_id, creada_en DESC);

      -- ---- Errores recurrentes (ADR 0005) ----
      -- categoria_id sin cascada: borrar una categoría no debe borrar el historial de errores de nadie.
      CREATE TABLE errores (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        perfil_id uuid NOT NULL REFERENCES perfiles_idioma (id) ON DELETE CASCADE,
        categoria_id integer NOT NULL REFERENCES categorias_error (id) ON DELETE RESTRICT,
        clave_patron text NOT NULL,
        dicho text NOT NULL,
        correccion text NOT NULL,
        explicacion text NOT NULL,
        veces_visto integer NOT NULL DEFAULT 1 CHECK (veces_visto >= 0),
        sesiones_sin_aparecer integer NOT NULL DEFAULT 0 CHECK (sesiones_sin_aparecer >= 0),
        primera_vez timestamptz NOT NULL DEFAULT now(),
        ultima_vez timestamptz NOT NULL DEFAULT now(),
        estado text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'superado')),
        superado_en timestamptz,
        UNIQUE (perfil_id, clave_patron),
        CHECK ((estado = 'superado') = (superado_en IS NOT NULL))
      );
      CREATE INDEX errores_perfil_estado ON errores (perfil_id, estado, veces_visto DESC);

      CREATE TABLE apariciones_error (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        error_id uuid NOT NULL REFERENCES errores (id) ON DELETE CASCADE,
        sesion_id uuid NOT NULL REFERENCES sesiones (id) ON DELETE CASCADE,
        dicho text NOT NULL,
        correccion text NOT NULL,
        gravedad text NOT NULL CHECK (gravedad IN ('menor', 'repetido', 'cambia_sentido')),
        creada_en timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX apariciones_error_error ON apariciones_error (error_id);
      CREATE INDEX apariciones_error_sesion ON apariciones_error (sesion_id);

      -- ---- Vocabulario con repaso espaciado (ADR 0006, FSRS) ----
      CREATE TABLE tarjetas_vocabulario (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        perfil_id uuid NOT NULL REFERENCES perfiles_idioma (id) ON DELETE CASCADE,
        expresion text NOT NULL CHECK (btrim(expresion) <> ''),
        traduccion text NOT NULL,
        ejemplo text NOT NULL DEFAULT '',
        sesion_origen_id uuid REFERENCES sesiones (id) ON DELETE SET NULL,
        estado text NOT NULL DEFAULT 'nueva' CHECK (estado IN ('nueva', 'aprendiendo', 'repaso', 'reaprendiendo')),
        estabilidad real NOT NULL DEFAULT 0 CHECK (estabilidad >= 0),
        dificultad real NOT NULL DEFAULT 0 CHECK (dificultad >= 0),
        vence timestamptz NOT NULL DEFAULT now(),
        ultimo_repaso timestamptz,
        repeticiones integer NOT NULL DEFAULT 0 CHECK (repeticiones >= 0),
        lapsos integer NOT NULL DEFAULT 0 CHECK (lapsos >= 0),
        creada_en timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX tarjetas_vocabulario_expresion ON tarjetas_vocabulario (perfil_id, lower(expresion));
      CREATE INDEX tarjetas_vocabulario_vence ON tarjetas_vocabulario (perfil_id, vence);

      CREATE TABLE repasos_tarjeta (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tarjeta_id uuid NOT NULL REFERENCES tarjetas_vocabulario (id) ON DELETE CASCADE,
        nota smallint NOT NULL CHECK (nota BETWEEN 1 AND 4),
        repasada_en timestamptz NOT NULL DEFAULT now(),
        estabilidad_antes real NOT NULL,
        dificultad_antes real NOT NULL,
        dias_transcurridos real NOT NULL CHECK (dias_transcurridos >= 0)
      );
      CREATE INDEX repasos_tarjeta_tarjeta ON repasos_tarjeta (tarjeta_id, repasada_en);

      -- ---- Progreso en el currículo ----
      CREATE TABLE progreso_curriculo (
        perfil_id uuid NOT NULL REFERENCES perfiles_idioma (id) ON DELETE CASCADE,
        unidad_id uuid NOT NULL REFERENCES unidades_curriculo (id) ON DELETE CASCADE,
        estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'en_curso', 'completada')),
        actualizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (perfil_id, unidad_id)
      );
    `,
  },
  {
    id: "002_prompt_sistema_de_la_sesion",
    sql: `
      -- System prompt con el que se abrió la sesión, cifrado (ADR 0003: lleva ejemplos de lo que dijo el alumno).
      -- Se arma una vez al empezar y se reutiliza en cada turno: no cambia aunque cambien los errores o las
      -- tarjetas, y la caché de prompts del proveedor lo aprovecha.
      ALTER TABLE sesiones ADD COLUMN prompt_sistema text;
      CREATE INDEX sesiones_perfil_en_curso ON sesiones (perfil_id) WHERE estado = 'en_curso';
    `,
  },
  {
    id: "003_cifrado_v2",
    sql: `
      -- Explicación de cada aparición, cifrada: al borrar una sesión, el error recupera como ejemplo la última
      -- aparición que quede, con su explicación. Las apariciones anteriores a esta migración no la tienen.
      ALTER TABLE apariciones_error ADD COLUMN explicacion text;
      -- errores.explicacion, tarjetas_vocabulario.ejemplo y el resto pasan a v2 (con AAD) en el arranque, desde el
      -- código: ver migrarCifrado en src/recifrado.ts (ADR 0003).
    `,
  },
  {
    id: "004_uso_ia",
    sql: `
      -- Llamadas a la IA por usuario y día (UTC), para la cuota diaria (IA_LLAMADAS_DIARIAS; ver src/ia/limites.ts).
      CREATE TABLE uso_ia (
        usuario_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
        dia date NOT NULL,
        llamadas integer NOT NULL CHECK (llamadas >= 0),
        PRIMARY KEY (usuario_id, dia)
      );
    `,
  },
  {
    id: "005_leccion_del_dia",
    sql: `
      -- Una lección usa dos prompts: el que genera la lección (primer mensaje del tutor) y el de la práctica
      -- guiada (version_prompt). Se guarda la versión de los dos (ADR 0001 y 0011).
      ALTER TABLE sesiones ADD COLUMN version_prompt_leccion text;
      -- Como mucho una unidad en curso por perfil (la actual): elegir otra a mano devuelve la anterior a pendiente.
      CREATE UNIQUE INDEX progreso_curriculo_una_en_curso ON progreso_curriculo (perfil_id) WHERE estado = 'en_curso';
    `,
  },
  {
    id: "006_voz",
    sql: `
      -- Si el alumno dictó el mensaje por voz (ADR 0013). El audio no se guarda nunca: solo el texto que revisó y envió.
      ALTER TABLE mensajes_sesion ADD COLUMN origen text NOT NULL DEFAULT 'texto' CHECK (origen IN ('texto', 'voz'));
      -- Palabras que el reconocimiento entendió con poca confianza: JSON cifrado (v2, ADR 0003). NULL si no hay.
      ALTER TABLE mensajes_sesion ADD COLUMN palabras_dudosas text;
      -- Peticiones al servicio de voz por usuario y día (UTC), para su cuota (VOZ_PETICIONES_DIARIAS).
      CREATE TABLE uso_voz (
        usuario_id uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
        dia date NOT NULL,
        llamadas integer NOT NULL CHECK (llamadas >= 0),
        PRIMARY KEY (usuario_id, dia)
      );
    `,
  },
  {
    id: "007_tipo_de_sesion",
    sql: `
      -- Tipo de cada sesión (ADR 0014): 'web' (cookie) o 'movil' (la app, con Authorization: Bearer). Una sesión solo
      -- vale por su vía y caduca con los plazos de su tipo (PLAZOS_SESION en src/auth.ts). Las que ya había son web.
      ALTER TABLE sesiones_auth ADD COLUMN tipo text NOT NULL DEFAULT 'web' CHECK (tipo IN ('web', 'movil'));
      ALTER TABLE sesiones_auth ALTER COLUMN tipo DROP DEFAULT;
    `,
  },
  {
    id: "008_reevaluacion",
    sql: `
      -- Reevaluación periódica (ADR 0015). Hasta cuándo la pospuso el alumno («Recordármelo en una semana»); NULL si no.
      ALTER TABLE perfiles_idioma ADD COLUMN reevaluacion_pospuesta_hasta timestamptz;
      -- De qué niveles partía una reevaluación (los del perfil al hacerla) y el comentario de la IA sobre qué ha
      -- cambiado, cifrado (v2, ADR 0003: cita frases de la prueba). NULL en las iniciales y en las reevaluaciones
      -- anteriores a esta migración: esas no tienen comparación.
      ALTER TABLE evaluaciones ADD COLUMN niveles_anteriores jsonb;
      ALTER TABLE evaluaciones ADD COLUMN comentario_cambios text;
      ALTER TABLE evaluaciones ADD CONSTRAINT evaluaciones_comparacion_completa
        CHECK ((niveles_anteriores IS NULL) = (comentario_cambios IS NULL));
      ALTER TABLE evaluaciones ADD CONSTRAINT evaluaciones_comparacion_solo_reevaluacion
        CHECK (niveles_anteriores IS NULL OR tipo = 'reevaluacion');
    `,
  },
  {
    id: "009_varios_usuarios",
    sql: `
      -- Roles (ADR 0016). La cuenta más antigua (hasta ahora, la única) es la de quien administra.
      ALTER TABLE usuarios ADD COLUMN rol text NOT NULL DEFAULT 'alumno' CHECK (rol IN ('admin', 'alumno'));
      UPDATE usuarios SET rol = 'admin' WHERE id = (SELECT id FROM usuarios ORDER BY creado_en, id LIMIT 1);
      -- Último uso de la cuenta, para la lista del admin: se apunta al entrar y con el de la sesión (como mucho cada
      -- minuto). Las sesiones se borran al salir, así que no basta con mirarlas.
      ALTER TABLE usuarios ADD COLUMN ultimo_uso timestamptz;
      UPDATE usuarios u SET ultimo_uso = (SELECT max(s.ultimo_uso) FROM sesiones_auth s WHERE s.usuario_id = u.id);

      -- Invitaciones de un solo uso. Solo el SHA-256 (hex) del token, como en sesiones_auth: una copia de la base de
      -- datos no sirve para registrarse. Con correo, solo vale para ese correo.
      -- Borrar la cuenta que la creó o la que la usó borra la invitación (con ella se va el correo invitado).
      CREATE TABLE invitaciones (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        correo text CHECK (correo = lower(btrim(correo)) AND correo <> ''),
        creada_por uuid REFERENCES usuarios (id) ON DELETE CASCADE,
        creada_en timestamptz NOT NULL DEFAULT now(),
        caduca_en timestamptz NOT NULL,
        usada_en timestamptz,
        usada_por uuid REFERENCES usuarios (id) ON DELETE CASCADE,
        revocada_en timestamptz,
        CHECK ((usada_en IS NULL) = (usada_por IS NULL)),
        CHECK (usada_en IS NULL OR revocada_en IS NULL)
      );
      CREATE INDEX invitaciones_creada ON invitaciones (creada_en DESC);
    `,
  },
  {
    id: "010_limites",
    sql: `
      -- Límites que antes vivían en la memoria de la API (ADR 0019): intentos de entrar y de la contraseña actual,
      -- pares (IP, correo) conocidos, llamadas a la vez a la IA y a la voz y el «un turno a la vez» de cada sesión.
      -- Sobreviven a un reinicio y valen con varias copias de la API. Ver src/limites.ts.
      -- La clave es «espacio[:tipo]:HMAC-SHA-256» (y «/id» en los huecos de concurrencia): nunca un correo ni una IP
      -- en claro. COLLATE "C": los huecos de un grupo se cuentan por rango de clave.
      -- Una fila caducada no cuenta (toda consulta mira caduca_en) y la purga horaria la borra.
      CREATE TABLE limites (
        clave text COLLATE "C" PRIMARY KEY CHECK (clave ~ '^[a-z0-9]+(:[a-z])?:[0-9a-f]{64}(/[0-9a-f]{32})?$'),
        contador integer NOT NULL DEFAULT 0 CHECK (contador >= 0),
        bloqueado boolean NOT NULL DEFAULT false,
        caduca_en timestamptz NOT NULL,
        -- Si la fila es de una cuenta (par conocido, hueco de la IA o de la voz): se borra con ella.
        usuario_id uuid REFERENCES usuarios (id) ON DELETE CASCADE
      );
      CREATE INDEX limites_caduca ON limites (caduca_en);
      CREATE INDEX limites_usuario ON limites (usuario_id) WHERE usuario_id IS NOT NULL;
    `,
  },
];

/**
 * Aplica las migraciones pendientes en una sola transacción. El bloqueo consultivo de transacción hace que, si
 * arrancan dos copias a la vez, la segunda espere y luego no encuentre nada pendiente. Si una migración falla,
 * no queda ninguna a medias. Devuelve los id aplicados ahora.
 */
export async function migrar(pool: Pool, migraciones: readonly Migracion[] = MIGRATIONS): Promise<string[]> {
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT pg_advisory_xact_lock($1)", [BLOQUEO_MIGRACIONES]);
    await cliente.query(
      "CREATE TABLE IF NOT EXISTS migraciones (id text PRIMARY KEY, aplicada_en timestamptz NOT NULL DEFAULT now())",
    );
    const { rows } = await cliente.query<{ id: string }>("SELECT id FROM migraciones");
    const hechas = new Set(rows.map((r) => r.id));
    const aplicadas: string[] = [];
    for (const migracion of migraciones) {
      if (hechas.has(migracion.id)) continue;
      await cliente.query(migracion.sql);
      await cliente.query("INSERT INTO migraciones (id) VALUES ($1)", [migracion.id]);
      aplicadas.push(migracion.id);
    }
    await cliente.query("COMMIT");
    return aplicadas;
  } catch (error) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    cliente.release();
  }
}

/** Ejecuta `trabajo` dentro de una transacción con su propio cliente del pool. */
export async function enTransaccion<T>(pool: Pool, trabajo: (cliente: Cliente) => Promise<T>): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await trabajo(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (error) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    cliente.release();
  }
}
