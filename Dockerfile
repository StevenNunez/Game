# Servidor Colyseus (presencia en tiempo real). Vercel no mantiene WebSockets
# abiertos, así que este servidor va en otro host: Render, Fly.io, Railway, etc.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace server --include-workspace-root
COPY shared shared
COPY server server
ENV NODE_ENV=production
EXPOSE 2567
CMD ["npm", "start", "-w", "server"]
