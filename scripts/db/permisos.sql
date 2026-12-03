-- Cuenta de la API con los permisos justos (servicio db-permisos de compose.yaml).
--
-- POSTGRES_USER (ltech) es superusuario: puede leer archivos del servidor y ejecutar programas con
-- COPY ... PROGRAM. La API entra con ltech_app, que solo es dueña de las tablas de LTECH: si alguien
-- llegara a ejecutar SQL a través de la API, no saldría de la base de datos.
--
-- Se ejecuta en cada arranque y se puede repetir: crea la cuenta si falta, le pone la contraseña de
-- POSTGRES_APP_PASSWORD y le pasa las tablas que haya creado antes otra cuenta (bases de datos de
-- antes de este cambio, cuando la API entraba como ltech).
\set ON_ERROR_STOP on
\getenv app_password APP_PASSWORD
\if :{?app_password}
\else
  \echo 'Falta APP_PASSWORD (POSTGRES_APP_PASSWORD en .env)'
  \quit 1
\endif

SELECT 'CREATE ROLE ltech_app' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ltech_app')
\gexec
ALTER ROLE ltech_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'app_password';

-- Solo esta base de datos, y nadie más que las dos cuentas de LTECH.
REVOKE ALL ON DATABASE ltech FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE ltech TO ltech_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO ltech_app;

-- Las migraciones de la API crean y cambian tablas: tiene que ser su dueña. Las que crea ella misma (también
-- `limites`, migración 010) ya son suyas y no necesitan nada más: el bloque de abajo solo arregla las de otra cuenta.
DO $$
DECLARE
  objeto record;
BEGIN
  FOR objeto IN
    SELECT c.oid::regclass AS nombre, c.relkind FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND pg_get_userbyid(c.relowner) <> 'ltech_app'
      -- Las secuencias de una columna cambian de dueño con su tabla.
      AND NOT (c.relkind = 'S' AND EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO ltech_app',
      CASE objeto.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW'
        WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
      objeto.nombre);
  END LOOP;
  FOR objeto IN
    SELECT p.oid::regprocedure AS nombre, p.prokind FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND pg_get_userbyid(p.proowner) <> 'ltech_app'
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO ltech_app',
      CASE objeto.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END,
      objeto.nombre);
  END LOOP;
END
$$;
