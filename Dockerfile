FROM node:26.15.1

# https://github.com/Yelp/dumb-init
ADD --chmod=755 https://github.com/Yelp/dumb-init/releases/download/v1.2.5/dumb-init_1.2.5_x86_64 /usr/bin/dumb-init

# https://github.com/wader/static-ffmpeg
# ffmpeg and ffprobe, two files with all they need inside: Debian's stay at the
# version its release began with.
COPY --from=mwader/static-ffmpeg:9.1-1@sha256:52d9dd0ea1d6521e6205634f27bb187860b1c5a4bb8f7f1279aded27184ae138 /ffmpeg /ffprobe /usr/local/bin/

ARG YT_DLP_VERSION=2026.12.12

# Install upstream yt-dlp and its matching YouTube challenge solver together.
# Debian's yt-dlp can lag behind YouTube changes. Node is enabled by the job.
# tor comes from Debian's backports, which follow its newest version. It is
# installed but never started by the image; a job starts it on demand when
# YT_DLP_TOR is enabled. The packaged service stays disabled.
RUN . /etc/os-release \
    && echo "deb http://deb.debian.org/debian $VERSION_CODENAME-backports main" > /etc/apt/sources.list.d/backports.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3-venv ca-certificates "tor/$VERSION_CODENAME-backports" \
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
