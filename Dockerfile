# Imagen de la demo para Cloud Run: frontend compilado + servidor de sync en un solo contenedor.

FROM node:22-slim AS compilacion
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY --from=compilacion /app/dist ./dist
# Época fija: el playground no se puede reiniciar desde la app y sobrevive a reinicios de la instancia.
ENV EPOCA=playground
USER node
CMD ["node", "server/server.js"]
