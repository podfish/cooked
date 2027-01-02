# Cooked relay: nginx with the RTMP module, from Ubuntu 26.04's own packages.
# Takes one RTMP upload from OBS and copies it to each platform.
FROM ubuntu:26.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        nginx libnginx-mod-rtmp gettext-base stunnel4 curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --shell /usr/sbin/nologin relay \
    && mkdir -p /var/lib/cooked-relay \
    && chown relay:relay /var/lib/cooked-relay

COPY nginx.conf.template /etc/cooked-relay/nginx.conf.template
COPY targets.sh /usr/local/bin/cooked-targets
COPY redact.sh /usr/local/bin/cooked-redact
COPY entrypoint.sh /usr/local/bin/cooked-relay
COPY stunnel-entrypoint.sh /usr/local/bin/cooked-stunnel
COPY bandwidth-meter.sh /usr/local/bin/cooked-bandwidth-meter
RUN chmod 0755 /usr/local/bin/cooked-relay /usr/local/bin/cooked-stunnel /usr/local/bin/cooked-bandwidth-meter /usr/local/bin/cooked-redact \
    && chmod 0644 /usr/local/bin/cooked-targets

USER relay
EXPOSE 1935 8080
ENTRYPOINT ["/usr/local/bin/cooked-relay"]
