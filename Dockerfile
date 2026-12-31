FROM node:22-alpine
LABEL io.modelcontextprotocol.server.name="io.github.zsqo/fakturakit"
LABEL org.opencontainers.image.source="https://github.com/zsqo/stripe-zugferd-xrechnung-validator"
LABEL org.opencontainers.image.description="FakturaKit German 2027 E-Rechnung (ZUGFeRD 2.3 PDF/A-3b & XRechnung 3.0.2) MCP Server"
LABEL org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY package.json validate-erechnung.mjs mcp-server.mjs ./
ENTRYPOINT ["node", "mcp-server.mjs"]