export function createRequestGuard() {
    let mutation = 0
    let statusSeq = 0
    let statusLatest = 0
    let overlaySeq = 0
    let overlayLatest = 0
    return {
        beginMutation() {
            mutation += 1
            return mutation
        },
        endMutation() {
            mutation += 1
        },
        beginStatus() {
            statusSeq += 1
            statusLatest = statusSeq
            return { seq: statusSeq, mutation }
        },
        acceptStatus(ticket) {
            return Boolean(ticket) && ticket.mutation === mutation && ticket.seq === statusLatest
        },
        isCurrentStatus(ticket) {
            return Boolean(ticket) && ticket.mutation === mutation && ticket.seq === statusLatest
        },
        beginOverlay() {
            overlaySeq += 1
            overlayLatest = overlaySeq
            return { seq: overlaySeq, mutation }
        },
        acceptOverlay(ticket) {
            return Boolean(ticket) && ticket.mutation === mutation && ticket.seq === overlayLatest
        },
        isCurrentOverlay(ticket) {
            return Boolean(ticket) && ticket.mutation === mutation && ticket.seq === overlayLatest
        },
    }
}
