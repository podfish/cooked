// The console often offers only a Teredo IPv6 candidate. Greenlight
// (packages/desktop/main/helpers/xcloudapi.ts, MIT) decodes the IPv4 address
// and port hidden inside it and adds them as extra host candidates, which is
// what lets a plain IPv4 home network connect. This does the same.

import { Address6 } from 'ip-address'

export function teredoCandidates(remoteCandidates) {
    const result = []
    for (const key in remoteCandidates) {
        const entry = remoteCandidates[key]
        const parts = typeof entry?.candidate === 'string' ? entry.candidate.split(' ') : []

        if (parts.length > 4 && parts[4].substring(0, 4) === '2001') {
            try {
                const teredo = new Address6(parts[4]).inspectTeredo()
                result.push({
                    candidate: 'a=candidate:10 1 UDP 1 ' + teredo.client4 + ' 9002 typ host ',
                    messageType: 'iceCandidate',
                    sdpMLineIndex: '0',
                    sdpMid: '0',
                })
                result.push({
                    candidate: 'a=candidate:11 1 UDP 1 ' + teredo.client4 + ' ' + teredo.udpPort + ' typ host ',
                    messageType: 'iceCandidate',
                    sdpMLineIndex: '0',
                    sdpMid: '0',
                })
            } catch {
                // Not a Teredo address after all; keep the original candidate only.
            }
        }
        result.push(entry)
    }
    return result
}
