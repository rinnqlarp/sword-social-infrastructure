FROM node:22-alpine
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
