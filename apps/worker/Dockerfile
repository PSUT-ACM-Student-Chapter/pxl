# syntax=docker/dockerfile:1

FROM golang:1.24-bookworm AS builder
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/pxl-worker ./cmd/pxl-worker

# Tiny (~15 MB) runtime target for non-judging sidecars (cluster-sync, cas-proxy, sse-relay).
FROM alpine:3.21 AS slim
RUN apk add --no-cache ca-certificates \
    && adduser -D -u 1001 pxl
COPY --from=builder /out/pxl-worker /usr/local/bin/pxl-worker
USER pxl
ENTRYPOINT ["/usr/local/bin/pxl-worker"]
CMD ["--help"]

FROM ubuntu:24.04 AS runtime
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      g++ \
      git \
      make \
      libcap-dev \
      libsystemd-dev \
      pkg-config \
      openjdk-21-jdk-headless \
      python3 \
    && git clone --depth 1 --branch v2.7 https://github.com/ioi/isolate.git /tmp/isolate \
    && test "$(git -C /tmp/isolate rev-parse HEAD)" = "8f185bb37f3f23e29b33b0c7727c91c13429abe3" \
    && make -C /tmp/isolate isolate \
    && make -C /tmp/isolate install \
    && rm -rf /tmp/isolate \
    && apt-get purge -y --auto-remove git make libcap-dev libsystemd-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

# Pre-compile bits/stdc++.h using #include_next (prevents infinite self-include on arch/flag fallback)
# and dynamically resolve the host triplet include directory (works on both x86_64 and arm64).
RUN set -eu; \
    mkdir -p /opt/pxl-pch/bits; \
    STDC_HEADER="$(find /usr/include -path '*/bits/stdc++.h' -print -quit)"; \
    if [ -n "$STDC_HEADER" ]; then \
      printf '#include_next <bits/stdc++.h>\n' > /opt/pxl-pch/bits/stdc++.h; \
      g++ -std=gnu++20 -O2 -x c++-header "$STDC_HEADER" -o /opt/pxl-pch/bits/stdc++.h.gch; \
    fi

# Pre-bake JVM Class Data Sharing (CDS) archive with matching SerialGC + heap ceiling (cuts Java startup ~4x).
RUN mkdir -p /opt/pxl-jvm \
    && java -Xmx256m -XX:+UseSerialGC -Xshare:dump -XX:SharedArchiveFile=/opt/pxl-jvm/pxl.jsa

COPY --from=builder /out/pxl-worker /usr/local/bin/pxl-worker
RUN mkdir -p /var/lib/pxl-cas && chmod 0700 /var/lib/pxl-cas

ENV PXL_CPP_PCH_DIR=/opt/pxl-pch \
    PXL_JAVA_CDS_ARCHIVE=/opt/pxl-jvm/pxl.jsa

ENTRYPOINT ["/usr/local/bin/pxl-worker"]
CMD ["--help"]
