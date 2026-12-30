FROM node:22-slim
RUN apt-get update && apt-get install -y ffmpeg
WORKDIR /app
COPY . .
ENV PORT=3000
USER node
CMD ["node","server.js"]
