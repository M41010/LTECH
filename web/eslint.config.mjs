import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // Los mismos que ignora eslint-config-next por defecto (al declarar globalIgnores se sustituyen).
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
