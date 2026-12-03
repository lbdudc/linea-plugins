FROM node:22

WORKDIR /app

COPY package.json .
COPY package-lock.json .
COPY .npmrc .
RUN npm ci

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo \"$VERSION_CODENAME\") stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli \
    && rm -rf /var/lib/apt/lists/*

COPY . .

# Root, on purpose: the playground starts containers through the host's Docker socket (docker-compose.yml mounts it), and the socket's
# group is the host's, which no fixed user of the image can be in.
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD curl -fs http://localhost:3001/api/agents/health || exit 1

CMD ["npm", "start"]
