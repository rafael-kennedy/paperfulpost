# The static IP relay (plan 0002, unit 4, R1-25): src/relay/relay-server.ts
# on Node, listening on PORT (8080). Not deployed in plan A: its host, and
# the fixed egress address the add-on promises, are a plan C processor
# decision, and it runs only once an account buys the add-on. Build from
# the repository root: docker build -f containers/relay/Dockerfile .
# STATIC_IP_RELAY_SECRET is a runtime secret, never baked into the image.
# Node 22.18 or later strips TypeScript types without a flag.
FROM node:22.18-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod --ignore-scripts
COPY tsconfig.json ./
COPY scripts/register-alias.mjs scripts/alias-hooks.mjs ./scripts/
COPY src ./src
USER node
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
CMD ["node", "--import", "./scripts/register-alias.mjs", "src/relay/relay-server.ts"]
