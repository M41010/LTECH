# Imagen de la web (contexto: ./web). Etapas:
#   desarrollo  next dev con el código montado
#   produccion  servidor autónomo de Next.js (output: "standalone"), sin npm y como usuario node
#
# Imagen base fijada por su huella: un cambio en Docker Hub no entra sin pasar por aquí.
FROM node:26.13.1-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS base

FROM base AS deps
WORKDIR /app
# Next.js fija el destino de los rewrites de /api/* al compilar. Si el servicio cambia de nombre en
# compose.yaml, hay que reconstruir.
ENV API_INTERNAL_URL=http://api:4000
COPY package.json package-lock.json ./
# Sin scripts de instalación: ninguna dependencia ejecuta código al instalarse.
RUN npm ci --ignore-scripts

FROM deps AS desarrollo
ENV NODE_ENV=development
ENV NEXT_TELEMETRY_DISABLED=1
# La IP que ve la API la pone la web, no el cliente (ip-real.cjs, ADR 0010).
ENV NODE_OPTIONS="--require /app/ip-real.cjs"
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
# HSTS en las cabeceras de la web si hay HTTPS (next.config.ts): se fija al compilar.
ARG COOKIE_SEGURA=0
ENV COOKIE_SEGURA=$COOKIE_SEGURA
COPY . .
RUN npm run build

FROM base AS produccion
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Fuera npm, npx, yarn y corepack: en producción solo hace falta node, y son código que se puede atacar.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY --from=build /app/public ./public
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/ip-real.cjs ./
# Caché de Next.js: en compose.yaml es un tmpfs de node, porque el resto es de solo lectura.
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
# ip-real.cjs se carga antes que Next: descarta las cabeceras de IP del cliente y pone la del socket (ADR 0010).
CMD ["node", "--require", "./ip-real.cjs", "server.js"]
