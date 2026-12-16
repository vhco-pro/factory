FROM docker.io/oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY src/ src/
COPY public/ public/
RUN bun run build && bun build src/server.ts --compile --outfile dist/factory

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
WORKDIR /app
COPY --from=build /app/dist/factory /app/dist/factory
COPY --from=build /app/dist/dashboard.js /app/dist/dashboard.js
COPY --from=build /app/public /app/public
ENV FACTORY_BIND=0.0.0.0
USER nonroot:nonroot
EXPOSE 4329
ENTRYPOINT ["/app/dist/factory"]
