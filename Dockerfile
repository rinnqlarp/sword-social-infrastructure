FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fontconfig fonts-dejavu-core curl python3 python3-venv python3-pip build-essential && rm -rf /var/lib/apt/lists/* && mkdir -p /usr/share/fonts/truetype/dosis /app/scripts && curl -L --fail -o /usr/share/fonts/truetype/dosis/Dosis.ttf 'https://github.com/google/fonts/raw/main/ofl/dosis/Dosis%5Bwght%5D.ttf' && fc-cache -f
RUN python3 -m venv /opt/whisper-venv && /opt/whisper-venv/bin/pip install --no-cache-dir --upgrade pip && /opt/whisper-venv/bin/pip install --no-cache-dir faster-whisper==1.1.1 requests
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY scripts ./scripts
RUN npm run build
ENV NODE_ENV=production
ENV WHISPER_MODEL=small
ENV WHISPER_MODEL_DIR=/var/data/models/faster-whisper
EXPOSE 8080
CMD ["sh","-c","npx prisma db push && node dist/server.js"]
