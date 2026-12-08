import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
export async function readJson(path, fallback, maxBytes = 10_000_000) {
    let source;
    try {
        source = await readFile(path, 'utf8');
    }
    catch (error) {
        if (error.code === 'ENOENT' && arguments.length > 1)
            return fallback;
        throw error;
    }
    if (Buffer.byteLength(source, 'utf8') > maxBytes)
        throw new Error('JSON 数据超出安全大小限制');
    return JSON.parse(source);
}
/** Atomic write in the plugin-owned data directory. Never called for legacy plugin paths. */
export async function writeJsonAtomic(path, value) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + '.' + process.pid + '.' + randomUUID() + '.tmp';
    try {
        await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        await rename(temporary, path);
    }
    catch (error) {
        await rm(temporary, { force: true });
        throw error;
    }
}
export function text(value, max = 120_000) {
    if (typeof value !== 'string')
        return '';
    if (value.length > max || value.includes('\0'))
        throw new Error('文本字段超出安全长度');
    return value.trim();
}
