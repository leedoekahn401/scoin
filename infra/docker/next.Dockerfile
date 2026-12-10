# One Dockerfile for all four Next.js apps: --build-arg APP=pos|parent|kiosk|admin
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG APP
# NEXT_PUBLIC_* values are baked in at build time.
# Names must match packages/api-client/src/index.ts; without API_MODE=http the apps run on mock data.
ARG NEXT_PUBLIC_API_MODE=http
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
ARG NEXT_PUBLIC_KIOSK_DEVICE_KEY=
ENV NEXT_PUBLIC_API_MODE=${NEXT_PUBLIC_API_MODE} \
    NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL} \
    NEXT_PUBLIC_KIOSK_DEVICE_KEY=${NEXT_PUBLIC_KIOSK_DEVICE_KEY}
COPY . .
RUN pnpm install --frozen-lockfile
ENV NEXT_OUTPUT=standalone
RUN pnpm turbo run build --filter=@schoolcoin/${APP}... && mkdir -p apps/${APP}/public  # only parent ships a public/ folder

FROM node:22-alpine AS run
ARG APP
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/apps/${APP}/.next/standalone ./
COPY --from=build /repo/apps/${APP}/.next/static ./apps/${APP}/.next/static
COPY --from=build /repo/apps/${APP}/public ./apps/${APP}/public
ENV APP=${APP} PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000
CMD ["sh", "-c", "node apps/${APP}/server.js"]
