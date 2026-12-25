FROM node:24-alpine
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev
RUN apk add --no-cache libcap && setcap cap_net_bind_service=+ep /usr/local/bin/node

COPY index.js ./
COPY lib ./lib
COPY miniprogram/utils/xlsx.js ./miniprogram/utils/xlsx.js
COPY --chown=node:node data ./data

ENV NODE_ENV=production PORT=80
EXPOSE 80
USER node
CMD ["node", "index.js"]
