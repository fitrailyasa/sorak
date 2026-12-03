FROM rust:1-bookworm AS build
WORKDIR /src
COPY contracts /src/contracts
COPY server /src/server
WORKDIR /src/server
RUN cargo build --release

FROM debian:bookworm-slim
RUN useradd --system --uid 1001 --create-home sorak
COPY --from=build /src/server/target/release/sorak-server /usr/local/bin/sorak-server
USER sorak
ENV HOST=0.0.0.0
ENV PORT=8080
ENV DATA_DIR=/data
EXPOSE 8080
CMD ["sorak-server"]
