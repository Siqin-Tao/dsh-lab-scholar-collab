export function safeMemberId(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value))
        throw new Error('成员 ID 只允许 1–64 位字母、数字、下划线或连字符');
    return value;
}
export function paperDedupeUid(doi, title) {
    const normalizedDoi = String(doi || '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '').replace(/[.\s]+$/, '');
    if (normalizedDoi)
        return 'doi:' + normalizedDoi;
    const normalized = String(title || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (normalized.length < 8)
        throw new Error('论文标题太短，无法可靠去重');
    return 'title:' + normalized;
}
export function publishedYear(paper) {
    return paper.publishedAt.match(/^\d{4}/)?.[0] ?? '年份待核对';
}
