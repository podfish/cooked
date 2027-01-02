#!/bin/sh
# Shared target list for cooked-relay and cooked-stunnel. Output: slot|label|server|key

cooked_check_key() {
    case "$1" in
        *[!A-Za-z0-9_?=\&.:/-]*) fail "$2 key has characters a stream key never has (spaces, quotes, brackets, ;)" ;;
    esac
}

cooked_parse_url() {
    # Sets COOKED_SCHEME/HOST/HOST_BRACKETED/PORT/TAIL/IS_IP without echoing the URL.
    cp_label=$1
    cp_url=$2
    COOKED_SCHEME=""
    COOKED_HOST=""
    COOKED_HOST_BRACKETED=""
    COOKED_PORT=""
    COOKED_TAIL=""
    COOKED_IS_IP=0

    case "$cp_url" in
        rtmp://*) COOKED_SCHEME=rtmp; cp_rest=${cp_url#rtmp://} ;;
        rtmps://*) COOKED_SCHEME=rtmps; cp_rest=${cp_url#rtmps://} ;;
        *) fail "$cp_label server must start with rtmp:// or rtmps://" ;;
    esac

    case "$cp_rest" in
        *@*) fail "$cp_label server URL must not include credentials" ;;
    esac

    cp_bad=$(printf '%s' "$cp_url" | tr -d 'A-Za-z0-9_?=&.:/-' | tr -d '[]')
    [ -z "$cp_bad" ] || fail "$cp_label server URL has invalid characters"

    cp_authority=${cp_rest%%[/?]*}
    COOKED_TAIL=${cp_rest#"$cp_authority"}
    [ -n "$cp_authority" ] || fail "$cp_label server URL is missing a host"

    case "$cp_authority" in
        \[*\])
            COOKED_HOST=${cp_authority#\[}
            COOKED_HOST=${COOKED_HOST%\]}
            COOKED_PORT=""
            COOKED_IS_IP=1
            ;;
        \[*\]:*)
            cp_hostpart=${cp_authority%:*}
            case "$cp_hostpart" in
                \[*\]) ;;
                *) fail "$cp_label server has an invalid host" ;;
            esac
            COOKED_HOST=${cp_hostpart#\[}
            COOKED_HOST=${COOKED_HOST%\]}
            COOKED_PORT=${cp_authority##*:}
            COOKED_IS_IP=1
            ;;
        *\[*|*\]*)
            fail "$cp_label server has an invalid host"
            ;;
        *:*:*)
            fail "$cp_label server has an invalid host"
            ;;
        *:*)
            COOKED_HOST=${cp_authority%%:*}
            COOKED_PORT=${cp_authority#*:}
            ;;
        *)
            COOKED_HOST=$cp_authority
            COOKED_PORT=""
            ;;
    esac

    if [ "$COOKED_IS_IP" = 1 ]; then
        case "$COOKED_HOST" in
            ''|*[!0-9A-Fa-f:.]*) fail "$cp_label server has an invalid IPv6 address" ;;
            *:*) ;;
            *) fail "$cp_label server has an invalid IPv6 address" ;;
        esac
        COOKED_HOST_BRACKETED="[$COOKED_HOST]"
    else
        case "$COOKED_HOST" in
            ''|.*|*..*|*.) fail "$cp_label server has an invalid host name" ;;
            *[!A-Za-z0-9.-]*) fail "$cp_label server has an invalid host name" ;;
        esac
        case "$COOKED_HOST" in
            *[!0-9.]*)
                cp_oldifs=$IFS
                IFS=.
                for cp_namepart in $COOKED_HOST; do
                    case "$cp_namepart" in
                        ''|-*|*-) IFS=$cp_oldifs; fail "$cp_label server has an invalid host name" ;;
                    esac
                done
                IFS=$cp_oldifs
                ;;
            *)
                COOKED_IS_IP=1
                cp_octets=0
                cp_oldifs=$IFS
                IFS=.
                for cp_octet in $COOKED_HOST; do
                    case "$cp_octet" in
                        ''|*[!0-9]*) IFS=$cp_oldifs; fail "$cp_label server has an invalid IPv4 address" ;;
                    esac
                    cp_octets=$((cp_octets + 1))
                    cp_octet_trim=$cp_octet
                    while [ "${#cp_octet_trim}" -gt 1 ] && [ "${cp_octet_trim#0}" != "$cp_octet_trim" ]; do
                        cp_octet_trim=${cp_octet_trim#0}
                    done
                    if [ "${#cp_octet_trim}" -gt 3 ] || [ "$cp_octet_trim" -gt 255 ]; then
                        IFS=$cp_oldifs
                        fail "$cp_label server has an invalid IPv4 address"
                    fi
                done
                IFS=$cp_oldifs
                [ "$cp_octets" -eq 4 ] || fail "$cp_label server has an invalid IPv4 address"
                ;;
        esac
        COOKED_HOST_BRACKETED=$COOKED_HOST
    fi

    if [ -n "$COOKED_PORT" ]; then
        case "$COOKED_PORT" in
            *[!0-9]*) fail "$cp_label server ($COOKED_HOST_BRACKETED) has an invalid port" ;;
        esac
        cp_port=$COOKED_PORT
        while [ "${#cp_port}" -gt 1 ] && [ "${cp_port#0}" != "$cp_port" ]; do
            cp_port=${cp_port#0}
        done
        if [ "${#cp_port}" -gt 5 ] || [ "$cp_port" -lt 1 ] || [ "$cp_port" -gt 65535 ]; then
            fail "$cp_label server ($COOKED_HOST_BRACKETED) has an invalid port"
        fi
        COOKED_PORT=$cp_port
    fi
}

cooked_add_target() {
    cooked_parse_url "$2" "$3"
    if [ -n "$4" ]; then
        cooked_check_key "$4" "$2"
    fi
    printf '%s|%s|%s|%s\n' "$1" "$2" "$3" "$4"
}

emit_targets() {
    if [ -n "${TWITCH_KEY:-}" ]; then
        cooked_add_target twitch "Twitch" "${TWITCH_SERVER:-rtmp://live.twitch.tv/app}" "$TWITCH_KEY"
    fi

    if [ -n "${YOUTUBE_KEY:-}" ]; then
        cooked_add_target youtube "YouTube" "${YOUTUBE_SERVER:-rtmp://a.rtmp.youtube.com/live2}" "$YOUTUBE_KEY"
        if [ "${YOUTUBE_BACKUP:-}" = 1 ]; then
            cooked_add_target youtube-backup "YouTube backup" \
                "${YOUTUBE_BACKUP_SERVER:-rtmp://b.rtmp.youtube.com/live2?backup=1}" "$YOUTUBE_KEY"
        fi
    fi

    if [ -n "${TIKTOK_KEY:-}" ]; then
        [ -n "${TIKTOK_SERVER:-}" ] || fail "TIKTOK_SERVER is needed with TIKTOK_KEY (TikTok gives a new server URL per LIVE)"
        cooked_add_target tiktok "TikTok" "$TIKTOK_SERVER" "$TIKTOK_KEY"
    fi

    if [ -n "${FACEBOOK_KEY:-}" ]; then
        cooked_add_target facebook "Facebook" \
            "${FACEBOOK_SERVER:-rtmps://rtmp-api.facebook.com:443/rtmp}" "$FACEBOOK_KEY"
    fi

    if [ -n "${KICK_KEY:-}" ]; then
        cooked_add_target kick "Kick" \
            "${KICK_SERVER:-rtmps://fa723fc1b171.global-contribute.live-video.net:443/app}" "$KICK_KEY"
    fi

    extra_index=0
    for extra_url in ${EXTRA_PUSH:-}; do
        cooked_add_target "extra-$extra_index" "extra target" "$extra_url" ""
        extra_index=$((extra_index + 1))
    done
}

target_port() {
    case "$1" in
        twitch) echo 19351 ;;
        youtube) echo 19352 ;;
        youtube-backup) echo 19353 ;;
        tiktok) echo 19354 ;;
        facebook) echo 19355 ;;
        kick) echo 19356 ;;
        extra-*) echo $((19400 + ${1#extra-})) ;;
        *) fail "unknown target slot: $1" ;;
    esac
}
