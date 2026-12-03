# Guide manager as a container: build it first (npm run build:manager in the repository root), then
#   docker build -t fiori-guide-manager manager
#   docker run -p 8080:8080 -e TOURS_API_URL=https://<n8n>/webhook/fiori-guide -e FLP_URL=https://<host>/sap/bc/ui2/flp fiori-guide-manager
FROM node:22-alpine
WORKDIR /app
COPY dist/ ./
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.mjs"]
