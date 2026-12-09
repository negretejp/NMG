FROM ruby:3.3-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libsqlite3-dev \
    gosu \
    tzdata \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY Gemfile Gemfile.lock* ./
RUN bundle install --jobs=4 --retry=3

RUN useradd --create-home --shell /bin/sh nmg \
  && mkdir -p /data/backups /data/uploads \
  && chown -R nmg:nmg /app /data

COPY --chown=nmg:nmg . .
RUN chmod +x /app/entrypoint.sh

ENV HOST=0.0.0.0 \
    PORT=4173 \
    FORCE_HTTPS=1 \
    TRUST_PROXY=1 \
    NMG_DATA_DIR=/data \
    TZ=America/Mexico_City

EXPOSE 4173

# Arranca como root únicamente para ajustar permisos del disco montado en /data
# y cede ejecución a PID 1 como usuario "nmg" mediante gosu.
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["ruby", "server.rb"]
