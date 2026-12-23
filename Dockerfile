FROM node:24-alpine
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY index.js ./
COPY lib ./lib
COPY --chown=node:node data ./data

ENV NODE_ENV=production
EXPOSE 8080
USER node
CMD ["node", "index.js"]
