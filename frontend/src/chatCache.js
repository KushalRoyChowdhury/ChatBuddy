// Local, time-limited cache of opened chats (chatId -> server chat payload).
// Strictly a paint-ahead cache: the server copy is always fetched and wins.
// Entries expire after 48h.

const PREFIX = 'chatbuddy_chat_cache:';
const TTL_MS = 48 * 60 * 60 * 1000;
const keyFor = (chatId) => `${PREFIX}${chatId}`;

const isExpired = (entry) =>
    !entry || typeof entry.savedAt !== 'number' || Date.now() - entry.savedAt > TTL_MS;

const removeEntry = (key) => {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
};

// read cache; returns the cached chat payload or null (expired entries are dropped)
export function readChatCache(chatId) {
    try {
        const raw = localStorage.getItem(keyFor(chatId));
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (isExpired(entry)) { removeEntry(keyFor(chatId)); return null; }
        return entry.data || null;
    } catch (e) {
        return null;
    }
}

// drop expired entries; optionally keep one chatId untouched
function pruneExpired(keepKey) {
    try {
        const now = Date.now();
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (!key || !key.startsWith(PREFIX) || key === keepKey) continue;
            try {
                const entry = JSON.parse(localStorage.getItem(key));
                if (!entry || typeof entry.savedAt !== 'number' || now - entry.savedAt > TTL_MS) {
                    localStorage.removeItem(key);
                }
            } catch (e) {
                localStorage.removeItem(key);
            }
        }
    } catch (e) { /* ignore */ }
}

// evict the oldest cache entries until the write fits (best effort)
function makeRoomAndWrite(key, payload) {
    try {
        const others = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !k.startsWith(PREFIX) || k === key) continue;
            try {
                const entry = JSON.parse(localStorage.getItem(k));
                others.push({ k, savedAt: (entry && entry.savedAt) || 0 });
            } catch (e) {
                others.push({ k, savedAt: 0 });
            }
        }
        others.sort((a, b) => a.savedAt - b.savedAt); // oldest first
        for (const { k } of others) {
            localStorage.removeItem(k);
            try {
                localStorage.setItem(key, payload);
                return;
            } catch (e) { /* still too big, drop the next one */ }
        }
    } catch (e) { /* ignore */ }
}

export function writeChatCache(chatId, data) {
    const key = keyFor(chatId);
    let payload;
    try { payload = JSON.stringify({ savedAt: Date.now(), data }); }
    catch (e) { return; }
    try {
        localStorage.setItem(key, payload);
    } catch (e) {
        // quota exceeded — free what we can, then retry
        pruneExpired(key);
        try { localStorage.setItem(key, payload); }
        catch (e2) { makeRoomAndWrite(key, payload); }
    }
    pruneExpired(key);
}
