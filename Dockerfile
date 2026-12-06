# Stage 1 — build the React frontend
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
# Output: /app/dist/

# Stage 2 — run the Express server
FROM node:24-alpine AS runner
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ .
# Copy built frontend; server.js resolves ../dist → /app/dist by default
COPY --from=builder /app/dist /app/dist
RUN mkdir -p /app/server/uploads /app/server/data && chown node:node /app/server/uploads /app/server/data
USER node
EXPOSE 5000
CMD ["node", "server.js"]
