// Builds fetch options for calls to the local helper. Every POST carries a JSON
// body, even an empty one: the helper only accepts JSON on POST, which stops
// other web pages from posting plain forms to it.
export function requestInit(method, body) {
    if (body === undefined && method === 'POST') {
        body = {}
    }
    if (body === undefined) {
        return { method }
    }
    return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}
