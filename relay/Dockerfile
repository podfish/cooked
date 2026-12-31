# Cooked relay: nginx with the RTMP module, from Ubuntu 26.04's own packages.
# Takes one RTMP upload from OBS and copies it to each platform.
FROM ubuntu:26.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends nginx libnginx-mod-rtmp gettext-base \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --shell /usr/sbin/nologin relay

COPY nginx.conf.template /etc/cooked-relay/nginx.conf.template
COPY entrypoint.sh /usr/local/bin/cooked-relay
RUN chmod 0755 /usr/local/bin/cooked-relay

USER relay
EXPOSE 1935 8080
ENTRYPOINT ["/usr/local/bin/cooked-relay"]
