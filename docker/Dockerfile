FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY proxy.js dashboard.html ./
COPY lib ./lib
COPY config ./config

ENV NODE_ENV=production \
    PORT=3131 \
    HOST=0.0.0.0 \
    JIRA_DASHBOARD_NO_OPEN=1

RUN mkdir -p /app/data \
    && chown -R node:node /app

USER node

EXPOSE 3131

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3131)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "proxy.js"]
