const config = require('./config');

// Per-user runtime context, keyed by refresh token (stable across access token refreshes).
const contexts = new Map();

function now() {
    return Date.now();
}

function createContext(key, refreshToken) {
    return {
        key,
        refreshToken,
        lastUsed: now(),
        auth: null,          // google auth client, set by auth middleware
        drive: null,         // lazy drive client factory
        rootId: null,
        sub: {},             // cached subfolder ids (library, chats)
        profile: { data: null, at: 0 },
        user: { data: null, at: 0 },
        history: { data: null, at: 0 },
        memories: { data: null, at: 0 },
        chats: new Map(),    // chatId -> { data, at }
        files: new Map(),    // uploadId -> { buf, mimeType, fileName, at, size }
        fileBytes: 0,
        locks: new Map(),    // key -> promise chain
    };
}

function get(key, refreshToken) {
    let ctx = contexts.get(key);
    if (!ctx) {
        ctx = createContext(key, refreshToken);
        contexts.set(key, ctx);
    }
    ctx.lastUsed = now();
    return ctx;
}

function drop(key) {
    const ctx = contexts.get(key);
    if (!ctx) return;
    ctx.files.clear();
    contexts.delete(key);
}

function has(key) {
    return contexts.has(key);
}

// --- file cache (bounded by total bytes, LRU-ish eviction) ---
function putFile(ctx, uploadId, entry) {
    const existing = ctx.files.get(uploadId);
    if (existing) {
        ctx.fileBytes -= existing.size;
        ctx.files.delete(uploadId);
    }
    entry.at = now();
    entry.size = entry.buf.length;
    ctx.files.set(uploadId, entry);
    ctx.fileBytes += entry.size;

    // re-insert to keep Map order as LRU
    if (ctx.files.size > 1) {
        ctx.files.delete(uploadId);
        ctx.files.set(uploadId, entry);
    }

    while (ctx.fileBytes > config.LIMITS.CACHE_BYTES && ctx.files.size > 0) {
        const [oldestId, oldest] = ctx.files.entries().next().value;
        if (oldestId === uploadId && ctx.files.size === 1) break;
        ctx.files.delete(oldestId);
        ctx.fileBytes -= oldest.size;
    }
}

function getFile(ctx, uploadId) {
    const entry = ctx.files.get(uploadId);
    if (!entry) return null;
    if (now() - entry.at > config.TTL.FILES) {
        ctx.files.delete(uploadId);
        ctx.fileBytes -= entry.size;
        return null;
    }
    // bump LRU
    ctx.files.delete(uploadId);
    ctx.files.set(uploadId, entry);
    return entry;
}

function dropFile(ctx, uploadId) {
    const entry = ctx.files.get(uploadId);
    if (!entry) return;
    ctx.files.delete(uploadId);
    ctx.fileBytes -= entry.size;
}

// --- per-key mutex (read-modify-write serialization) ---
function withLock(ctx, key, fn) {
    const prev = ctx.locks.get(key) || Promise.resolve();
    const next = prev.catch(() => { }).then(fn);
    ctx.locks.set(key, next);
    const cleanup = () => {
        if (ctx.locks.get(key) === next) ctx.locks.delete(key);
    };
    next.then(cleanup, cleanup);
    return next;
}

// --- idle sweep ---
setInterval(() => {
    const cutoff = now() - config.TTL.CTX_IDLE;
    for (const [key, ctx] of contexts) {
        if (ctx.lastUsed < cutoff && ctx.locks.size === 0) {
            drop(key);
        }
    }
}, 60 * 1000).unref();

module.exports = { get, drop, has, putFile, getFile, dropFile, withLock, now };
