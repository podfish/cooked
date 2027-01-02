#!/bin/sh
# Replace platform stream keys with *** in stdin before logging.
set -u
export LC_ALL=C
# -W interactive keeps mawk unbuffered.
exec awk -W interactive '
function replace_all(s, key,    p) {
    if (key == "") return s
    while ((p = index(s, key)) > 0) {
        s = substr(s, 1, p - 1) "***" substr(s, p + length(key))
    }
    return s
}
function add_key(k,    i) {
    if (k == "") return
    for (i = 1; i <= n; i++) {
        if (keys[i] == k) return
    }
    n++
    keys[n] = k
}
function extra_key(u,    i, c, slash) {
    if (u == "") return
    slash = 0
    for (i = length(u); i >= 1; i--) {
        c = substr(u, i, 1)
        if (c == "/") { slash = i; break }
    }
    if (slash > 1 && slash < length(u)) {
        add_key(substr(u, slash + 1))
    }
}
BEGIN {
    n = 0
    add_key(ENVIRON["TWITCH_KEY"])
    add_key(ENVIRON["YOUTUBE_KEY"])
    add_key(ENVIRON["TIKTOK_KEY"])
    add_key(ENVIRON["FACEBOOK_KEY"])
    add_key(ENVIRON["KICK_KEY"])
    extra_count = split(ENVIRON["EXTRA_PUSH"], extra_targets, /[[:space:]]+/)
    for (i = 1; i <= extra_count; i++) {
        extra_key(extra_targets[i])
    }
    for (i = 1; i <= n; i++) {
        for (j = i + 1; j <= n; j++) {
            if (length(keys[j]) > length(keys[i])) {
                tmp = keys[i]; keys[i] = keys[j]; keys[j] = tmp
            }
        }
    }
}
{
    line = $0
    for (i = 1; i <= n; i++) {
        line = replace_all(line, keys[i])
    }
    print line
    fflush()
}'
