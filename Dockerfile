FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    fonts-liberation \
    fonts-noto-color-emoji \
    xvfb \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY docker-entrypoint.sh ./

RUN chmod +x /app/docker-entrypoint.sh \
  && mkdir -p /app/data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=9099 \
    DISPLAY=:99 \
    BROWSER_PATH=/usr/bin/chromium \
    BROWSER_NO_SANDBOX=1 \
    BROWSER_CONTAINER=1

EXPOSE 9099

VOLUME ["/app/data"]

ENTRYPOINT ["/app/docker-entrypoint.sh"]
