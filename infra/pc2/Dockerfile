# Vanilla PC^2 v9.10.0 multi-target image (server, WTI, noVNC admin, headless auto-judge).
# Kept completely standalone from PXL Arena.

ARG PC2_VERSION=9.10.0-7065
ARG PC2_DIR=pc2-9.10.0
ARG PC2_SHA256=ab60258228381cd24e766234d1e4cccdddf8b20fe2ba5785e95d1efc5af92392
ARG WTI_ARCHIVE=WebTeamInterface-1.1-7065.tar.gz
ARG WTI_DIR=WebTeamInterface-1.1

# ---------------------------------------------------------------------------
# Fetch & verify PC^2 once; strip unused docs/nested archives before copying
# ---------------------------------------------------------------------------
FROM debian:bookworm-slim AS fetcher

ARG PC2_VERSION
ARG PC2_DIR
ARG PC2_SHA256
ARG WTI_ARCHIVE
ARG WTI_DIR

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL -o /tmp/pc2.tar.gz \
      "https://github.com/pc2ccs/builds/releases/download/v${PC2_VERSION}/pc2-${PC2_VERSION}.tar.gz" \
    && echo "${PC2_SHA256}  /tmp/pc2.tar.gz" | sha256sum -c - \
    && mkdir -p /opt/pc2 /opt/wti \
    && tar -xzf /tmp/pc2.tar.gz -C /opt/pc2 --strip-components=1 "${PC2_DIR}" \
    && tar -xzf "/opt/pc2/projects/${WTI_ARCHIVE}" -C /opt/wti --strip-components=1 "${WTI_DIR}" \
    && rm -rf /tmp/pc2.tar.gz /opt/pc2/projects /opt/pc2/doc /opt/wti/doc /opt/wti/*.zip* \
    && chmod +x /opt/pc2/bin/* /opt/wti/bin/*

# ---------------------------------------------------------------------------
# 1. PC^2 Server (headless, internal RMI only)
# ---------------------------------------------------------------------------
FROM eclipse-temurin:17-jre-jammy AS server

COPY --from=fetcher /opt/pc2 /opt/pc2
COPY entrypoint.sh /usr/local/bin/pc2-entrypoint

RUN chmod +x /usr/local/bin/pc2-entrypoint \
    && useradd -u 1000 -m -s /bin/bash pc2 \
    && mkdir -p /data \
    && chown -R pc2:pc2 /data

USER pc2
WORKDIR /data
EXPOSE 50002
ENTRYPOINT ["/usr/local/bin/pc2-entrypoint", "server"]

# ---------------------------------------------------------------------------
# 2. PC^2 Web Team Interface (WTI - browser client for lab teams over HTTPS)
# ---------------------------------------------------------------------------
FROM eclipse-temurin:17-jre-jammy AS wti

COPY --from=fetcher /opt/wti /opt/wti
COPY entrypoint.sh /usr/local/bin/pc2-entrypoint

RUN chmod +x /usr/local/bin/pc2-entrypoint \
    && useradd -u 1000 -m -s /bin/bash pc2 \
    && chown -R pc2:pc2 /opt/wti

USER pc2
WORKDIR /opt/wti
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pc2-entrypoint", "wti"]

# ---------------------------------------------------------------------------
# 3. PC^2 Admin GUI via browser (Xvfb + Fluxbox + x11vnc + noVNC over HTTPS)
# ---------------------------------------------------------------------------
FROM eclipse-temurin:17-jre-jammy AS admin

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        xvfb \
        fluxbox \
        x11vnc \
        novnc \
        websockify \
        xterm \
        autocutsel \
        unzip \
        procps \
        fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && printf '<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0; url=vnc.html?autoconnect=true&resize=scale"></head><body></body></html>\n' \
      > /usr/share/novnc/index.html

COPY --from=fetcher /opt/pc2 /opt/pc2
COPY entrypoint.sh /usr/local/bin/pc2-entrypoint

RUN chmod +x /usr/local/bin/pc2-entrypoint \
    && useradd -u 1000 -m -s /bin/bash pc2 \
    && mkdir -p /home/pc2/.fluxbox /home/pc2/files \
    && printf '[begin] (PC2 Admin)\n  [exec] (PC2 Admin) {cd /home/pc2 && java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname=pc2-admin -Xms64M -Xmx512M -cp "/opt/pc2/lib/*" edu.csus.ecs.pc2.Starter}\n  [exec] (PC2 Judge GUI) {cd /home/pc2 && java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname=pc2-admin -Xms64M -Xmx512M -cp "/opt/pc2/lib/*" edu.csus.ecs.pc2.Starter}\n  [exec] (Terminal) {xterm}\n[end]\n' \
      > /home/pc2/.fluxbox/menu \
    && chown -R pc2:pc2 /home/pc2

USER pc2
WORKDIR /home/pc2
EXPOSE 6080
ENTRYPOINT ["/usr/local/bin/pc2-entrypoint", "admin"]

# ---------------------------------------------------------------------------
# 4. PC^2 Headless Auto-Judge (JDK + C/C++ + Python, fixed UID 1000 for tmpfs)
# ---------------------------------------------------------------------------
FROM eclipse-temurin:17-jdk-jammy AS judge

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        gcc \
        g++ \
        python3 \
        time \
        procps \
    && rm -rf /var/lib/apt/lists/*

COPY --from=fetcher /opt/pc2 /opt/pc2
COPY entrypoint.sh /usr/local/bin/pc2-entrypoint

RUN chmod +x /usr/local/bin/pc2-entrypoint \
    && useradd -u 1000 -m -s /bin/bash pc2judge \
    && mkdir -p /work \
    && chown -R pc2judge:pc2judge /work

USER pc2judge
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/pc2-entrypoint", "judge"]
