# Guide manager as a container: build it first (npm run build:manager in the repository root), then
#   docker build -t fiori-guide-manager manager
#   docker run -p 8080:80 fiori-guide-manager
# Mount your own config.json to point at your n8n:  -v $PWD/config.json:/usr/share/nginx/html/config.json:ro
FROM nginx:1.27-alpine
COPY dist/ /usr/share/nginx/html/
