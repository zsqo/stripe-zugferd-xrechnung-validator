FROM node:22-alpine
WORKDIR /app
COPY package.json validate-erechnung.mjs mcp-server.mjs ./
ENTRYPOINT ["node", "mcp-server.mjs"]
