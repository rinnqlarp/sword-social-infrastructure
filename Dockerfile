FROM node:22-alpine
RUN apk add --no-cache ffmpeg fontconfig ttf-dejavu curl && mkdir -p /usr/share/fonts/truetype/dosis && curl -L --fail -o /usr/share/fonts/truetype/dosis/Dosis.ttf 'https://github.com/google/fonts/raw/main/ofl/dosis/Dosis%5Bwght%5D.ttf' && fc-cache -f
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
RUN npm run build
ENV NODE_ENV=production
EXPOSE 8080
CMD ["sh","-c","npx prisma db push && node dist/server.js"]
