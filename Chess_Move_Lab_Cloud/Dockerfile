FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends stockfish ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && test -x /usr/games/stockfish

WORKDIR /app
COPY package.json server.js index.html ./

ENV NODE_ENV=production
ENV STOCKFISH_PATH=/usr/games/stockfish
ENV PORT=10000
EXPOSE 10000

CMD ["node", "server.js"]
