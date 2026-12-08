/** Bounded UTF-8 response reading shared by public metadata clients. */
export async function boundedResponseText(response, maxBytes) {
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > maxBytes) {
        await response.body?.cancel().catch(() => { });
        throw new Error('服务端响应超出安全大小');
    }
    if (!response.body)
        return response.text();
    const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0, text = '';
    try {
        for (;;) {
            const part = await reader.read();
            if (part.done)
                break;
            bytes += part.value.length;
            if (bytes > maxBytes) {
                await reader.cancel().catch(() => { });
                throw new Error('服务端响应超出安全大小');
            }
            text += decoder.decode(part.value, { stream: true });
        }
        return text + decoder.decode();
    }
    finally {
        reader.releaseLock();
    }
}
