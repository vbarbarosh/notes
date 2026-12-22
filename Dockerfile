FROM node:26.13.1

# https://github.com/Yelp/dumb-init
ADD --chmod=755 https://github.com/Yelp/dumb-init/releases/download/v1.2.5/dumb-init_1.2.5_x86_64 /usr/bin/dumb-init

ARG YT_DLP_VERSION=2026.10.26

# Install upstream yt-dlp and its matching YouTube challenge solver together.
# Debian's yt-dlp can lag behind YouTube changes. Node is enabled by the job.
# tor is installed but never started by the image; a job starts it on demand
# when YT_DLP_TOR is enabled. The packaged service stays disabled.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3-venv ffmpeg ca-certificates tor \
    && python3 -m venv /opt/yt-dlp \
    && /opt/yt-dlp/bin/pip install --no-cache-dir "yt-dlp[default]==${YT_DLP_VERSION}" \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/yt-dlp/bin:${PATH}"

# Leverage Docker's cache system.
# package.json will be changed less often than other files, so copy it first
# and install all dependencies.
USER node
WORKDIR /app

# A new volume takes the owner of the folder it is mounted on: the server can
# write to it.
RUN mkdir data

ENV LISTEN=0.0.0.0
ENV LOG_FILE=/dev/stdout
ENV NODE_ENV=production

COPY --chown=node:node package*.json .
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node src ./src

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["npm", "start"]
