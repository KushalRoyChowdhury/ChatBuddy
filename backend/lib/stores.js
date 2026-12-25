const config = require('./config');
const drive = require('./drive');
const cache = require('./cache');
const chatTree = require('./chatTree');

// directory names
const CHATS = 'chats';
const LIBRARY = 'library';

// --- date helpers ---
function dateString(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function recentDateString(d = new Date()) {
    const y = String(d.getFullYear()).slice(-2);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    return `${y}-${m}-${day}:${hh}`;
}

// --- user.json ---
const DEFAULT_USER = { nickname: '', cInstruction: '', key: '', baseUrl: '', model: '', webSearch: false, tinyfishKey: '', hasStarred: false };

async function loadUser(ctx) {
    if (ctx.user.data && cache.now() - ctx.user.at < config.TTL.CTX_IDLE) return ctx.user.data;
    const rootId = await drive.ensureRoot(ctx);
    let user = await drive.readJson(ctx, rootId, 'user.json');
    if (!user) {
        user = { ...DEFAULT_USER };
        await drive.writeJson(ctx, rootId, 'user.json', user);
    }
    user = { ...DEFAULT_USER, ...user };
    ctx.user = { data: user, at: cache.now() };
    return user;
}

// One-way unlock: once true it never goes back to false.
async function setStarred(ctx) {
    const rootId = await drive.ensureRoot(ctx);
    const current = await loadUser(ctx);
    const clean = { ...DEFAULT_USER, ...current, hasStarred: true };
    await drive.writeJson(ctx, rootId, 'user.json', clean);
    ctx.user = { data: clean, at: cache.now() };
    return clean;
}

async function saveUser(ctx, user) {
    const rootId = await drive.ensureRoot(ctx);
    const clean = {
        nickname: user.nickname || '',
        cInstruction: user.cInstruction || '',
        key: user.key || '',
        baseUrl: user.baseUrl || '',
        model: user.model || '',
        webSearch: user.webSearch === true,
        tinyfishKey: String(user.tinyfishKey || '').trim(),
        // unlock flag is backend-owned: never let a settings save clear it
        hasStarred: !!(await loadUser(ctx)).hasStarred || user.hasStarred === true,
        };
        await drive.writeJson(ctx, rootId, 'user.json', clean);
    ctx.user = { data: clean, at: cache.now() };
    return clean;
}

// --- memories ---
// memories-user.json   : [{content, saveDate: 'YYYY-MM-DD'}]
// memories-recent.json : [{content, saveDate: 'YY-MM-DD:HH', chatId}]

async function loadMemories(ctx) {
    if (ctx.memories.data && cache.now() - ctx.memories.at < config.TTL.CTX_IDLE) return ctx.memories.data;
    const rootId = await drive.ensureRoot(ctx);
    const [userMem, recentMem] = await Promise.all([
        drive.readJson(ctx, rootId, 'memories-user.json'),
        drive.readJson(ctx, rootId, 'memories-recent.json'),
    ]);
    const data = {
        user: Array.isArray(userMem) ? userMem : [],
        recent: Array.isArray(recentMem) ? recentMem : [],
    };
    ctx.memories = { data, at: cache.now() };
    return data;
}

// Fresh read -> mutate -> write, so parallel devices don't clobber memory updates.
// mutator(fresh) may return { changed: false } to skip the write.
async function updateMemories(ctx, mutator) {
    const rootId = await drive.ensureRoot(ctx);
    const [userMem, recentMem] = await Promise.all([
        drive.readJson(ctx, rootId, 'memories-user.json'),
        drive.readJson(ctx, rootId, 'memories-recent.json'),
    ]);
    const fresh = {
        user: Array.isArray(userMem) ? userMem : [],
        recent: Array.isArray(recentMem) ? recentMem : [],
    };
    const result = mutator ? mutator(fresh) : { changed: false };
    const shouldWrite = !result || result.changed !== false;
    if (shouldWrite) {
        await Promise.all([
            drive.writeJson(ctx, rootId, 'memories-user.json', fresh.user || []),
            drive.writeJson(ctx, rootId, 'memories-recent.json', fresh.recent || []),
        ]);
    }
    ctx.memories = { data: fresh, at: cache.now() };
    return result;
}

async function saveMemories(ctx, data) {
    const rootId = await drive.ensureRoot(ctx);
    await Promise.all([
        drive.writeJson(ctx, rootId, 'memories-user.json', data.user || []),
        drive.writeJson(ctx, rootId, 'memories-recent.json', data.recent || []),
    ]);
    ctx.memories = { data, at: cache.now() };
    return data;
}

function addMemory(list, content) {
    const text = String(content || '').trim();
    if (!text) return list;
    if (list.some(m => m.content === text)) return list;
    return [...list, { content: text, saveDate: dateString() }];
}

function removeMemory(list, content) {
    const text = String(content || '').trim();
    return list.filter(m => m.content !== text);
}

function trimMemories(list, limitChars) {
    let total = list.reduce((acc, m) => acc + m.content.length + 1, 0);
    const out = [...list];
    while (total > limitChars && out.length > 0) {
        const removed = out.shift();
        total -= removed.content.length + 1;
    }
    return out;
}

function setRecentMemory(recent, chatId, content) {
    const text = String(content || '').trim();
    const filtered = recent.filter(m => m.chatId !== chatId && m.id !== chatId);
    if (!text) return filtered;
    return [...filtered, { content: text, saveDate: recentDateString(), chatId }];
}

// --- history.json : [{chatId, title}] ---

async function loadHistory(ctx) {
    if (ctx.history.data && cache.now() - ctx.history.at < config.TTL.HISTORY) return ctx.history.data;
    const rootId = await drive.ensureRoot(ctx);
    const history = await drive.readJson(ctx, rootId, 'history.json');
    const data = Array.isArray(history) ? history : [];
    ctx.history = { data, at: cache.now() };
    return data;
}

async function saveHistory(ctx, history) {
    const rootId = await drive.ensureRoot(ctx);
    await drive.writeJson(ctx, rootId, 'history.json', history);
    ctx.history = { data: history, at: cache.now() };
    return history;
}

// Fresh read-modify-write of history.json under a lock.
// mutator(history) returns { next, changed }.
async function mergeHistory(ctx, mutator) {
    return cache.withLock(ctx, 'history', async () => {
        const rootId = await drive.ensureRoot(ctx);
        const raw = await drive.readJson(ctx, rootId, 'history.json');
        const current = Array.isArray(raw) ? raw : [];
        const { next, changed } = mutator(current);
        if (changed) {
            await drive.writeJson(ctx, rootId, 'history.json', next);
            ctx.history = { data: next, at: cache.now() };
        } else {
            ctx.history = { data: current, at: cache.now() };
        }
        return next;
    });
}

// stitched chat list: history titles + /chats lastModified
// reads history fresh and unions with /chats so a lost history update
// (parallel device) can't hide a chat — and heals history.json on the way.
async function loadChatList(ctx) {
    const rootId = await drive.ensureRoot(ctx);
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);

    const [historyRaw, chatFiles] = await Promise.all([
        drive.readJson(ctx, rootId, 'history.json'),
        drive.listChildren(ctx, chatsFolderId),
    ]);
    const history = Array.isArray(historyRaw) ? historyRaw : [];

    const lastUpdatedMap = new Map();
    const fileByName = new Map();
    for (const f of chatFiles) {
        if (!f.name || !f.name.endsWith('.json')) continue;
        const id = f.name.slice(0, -5);
        lastUpdatedMap.set(id, f.modifiedTime || null);
        fileByName.set(f.name, f);
    }

    const byId = new Map();
    for (const entry of history) {
        if (!entry || !entry.chatId) continue;
        const id = String(entry.chatId);
        byId.set(id, { chatId: id, title: entry.title || 'New Chat' });
    }

    // union: chats on drive but missing from history
    const missing = [...lastUpdatedMap.keys()].filter(id => !byId.has(id));
    if (missing.length > 0) {
        await Promise.all(missing.map(async (id) => {
            let title = 'New Chat';
            const file = fileByName.get(`${id}.json`);
            if (file) {
                try {
                    const buf = await drive.readMedia(ctx, file.id);
                    const parsed = JSON.parse(buf.toString('utf-8'));
                    if (parsed && parsed.title) title = String(parsed.title).slice(0, 120);
                } catch (e) { /* keep default */ }
            }
            byId.set(id, { chatId: id, title });
        }));

        // heal history.json so the next reader sees them too
        await mergeHistory(ctx, (current) => {
            const known = new Set(current.map(h => String(h.chatId)));
            const additions = [...byId.values()]
                .filter(e => !known.has(e.chatId))
                .map(e => ({ chatId: e.chatId, title: e.title }));
            if (additions.length === 0) return { next: current, changed: false };
            return { next: [...current, ...additions], changed: true };
        });
    } else {
        ctx.history = { data: history, at: cache.now() };
    }

    const list = [...byId.values()].map(entry => ({
        chatID: entry.chatId,
        title: entry.title || 'New Chat',
        lastUpdated: lastUpdatedMap.get(entry.chatId) || null,
        exists: lastUpdatedMap.has(entry.chatId),
    }));

    list.sort((a, b) => {
        const ta = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
        const tb = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
        return tb - ta;
    });

    return list;
}

// --- activePages is cache-only ---
// The branch switcher is not important enough to sync live to drive. It mutates
// ctx.chats in memory; the next real chat write (appendTurn/saveChat/rename)
// reads it from cache and persists it alongside the mutation. No timer, no flush.

// --- chats/<chatId>.json : {chatID, title, messages:[...]} ---

async function readChatFile(ctx, chatsFolderId, chatId) {
    const file = await drive.findChild(ctx, chatsFolderId, `${chatId}.json`);
    if (!file) return { data: { chatID: chatId, title: 'New Chat', messages: [] }, modifiedTime: null };
    const modifiedTime = file.modifiedTime || null;
    try {
        const buf = await drive.readMedia(ctx, file.id);
        const parsed = JSON.parse(buf.toString('utf-8'));
        if (parsed && Array.isArray(parsed.messages)) return { data: parsed, modifiedTime };
    } catch (e) { /* fall through to default */ }
    return { data: { chatID: chatId, title: 'New Chat', messages: [] }, modifiedTime };
}

// Cache hit verifies Drive modifiedTime first, so changes from another device show up.
async function loadChat(ctx, chatId, opts = {}) {
    const cached = ctx.chats.get(chatId);
    const fresh = opts.fresh === true;
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);

    if (cached && !fresh && cache.now() - cached.at < config.TTL.CHAT) {
        try {
            const meta = await drive.findChild(ctx, chatsFolderId, `${chatId}.json`);
            const mt = meta ? (meta.modifiedTime || null) : null;
            if (mt === (cached.modifiedTime || null)) {
                cached.at = cache.now();
                return cached.data;
            }
        } catch (e) {
            return cached.data;
        }
    }

    const { data, modifiedTime } = await readChatFile(ctx, chatsFolderId, chatId);
    const normalized = chatTree.normalizeChat(data);
    ctx.chats.set(chatId, { data: normalized, at: cache.now(), modifiedTime });
    return normalized;
}

async function saveChat(ctx, chatId, chat) {
    // cache holds the latest activePages (branch switcher never writes to drive)
    const cachedActive = ctx.chats.get(chatId)?.data?.activePages;
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);
    const normalized = chatTree.normalizeChat({ ...chat, chatID: chatId });
    const payload = {
        chatID: chatId,
        title: normalized.title || 'New Chat',
        messages: normalized.messages || [],
        activePages: { ...(normalized.activePages || {}), ...(cachedActive || {}) },
    };
    const written = await drive.writeJson(ctx, chatsFolderId, `${chatId}.json`, payload);
    ctx.chats.set(chatId, { data: payload, at: cache.now(), modifiedTime: (written && written.modifiedTime) || null });
    return payload;
}

// Delta write: re-reads the chat fresh, then APPENDS a new page (branch variant).
// The flat `messages` array is append-only — nothing is ever sliced, so every
// edit/regen variant survives and the UI can walk the tree.
async function appendTurn(ctx, chatId, turn) {
    const { userMessage, thinkMessage, assistantMessage, title, titleOverride, loopMessages, activePages } = turn;
    const cachedActive = ctx.chats.get(chatId)?.data?.activePages;
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);
    const { data: fresh } = await readChatFile(ctx, chatsFolderId, chatId);
    const chat = chatTree.normalizeChat(fresh);

    const nextMessages = Array.isArray(chat.messages) ? [...chat.messages] : [];
    nextMessages.push(userMessage);
    if (Array.isArray(loopMessages) && loopMessages.length > 0) {
        // full agentic loop verbatim: think / assistant(tool) / system(result) ... then final assistant
        for (const m of loopMessages) if (m) nextMessages.push(m);
    } else if (thinkMessage) {
        nextMessages.push(thinkMessage);
    }
    nextMessages.push(assistantMessage);

    const nextActive = { ...chat.activePages, ...(cachedActive || {}) };
    if (activePages && typeof activePages === 'object') {
        for (const k of Object.keys(activePages)) nextActive[k] = activePages[k];
    }
    if (userMessage && userMessage.turnId) {
        nextActive[userMessage.turnId] = userMessage.page || nextActive[userMessage.turnId] || 1;
    }

    const finalTitle = titleOverride || fresh.title || title || 'New Chat';
    const payload = { chatID: chatId, title: finalTitle, messages: nextMessages, activePages: nextActive };
    const written = await drive.writeJson(ctx, chatsFolderId, `${chatId}.json`, payload);
    ctx.chats.set(chatId, { data: payload, at: cache.now(), modifiedTime: (written && written.modifiedTime) || null });
    return payload;
}

// Branch switcher: cache-only, no drive write at all. Persisted later by the
// next real chat mutation (appendTurn/saveChat/renameChat) reading the cache.
async function setActivePages(ctx, chatId, activePages) {
    let cached = ctx.chats.get(chatId);
    if (!cached) {
        // cold chat (never loaded in this session) — one-time load into cache
        await loadChat(ctx, chatId);
        cached = ctx.chats.get(chatId) || { data: { chatID: chatId, title: 'New Chat', messages: [], activePages: {} }, at: cache.now(), modifiedTime: null };
        ctx.chats.set(chatId, cached);
    }
    const base = cached.data || { chatID: chatId, title: 'New Chat', messages: [], activePages: {} };
    const merged = { ...(base.activePages || {}), ...(activePages || {}) };
    const payload = { ...base, chatID: chatId, activePages: merged };
    cached.data = payload;
    cached.at = cache.now();
    return payload;
}

async function deleteChat(ctx, chatId) {
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);

    // 1. remove chat file
    const chatFile = await drive.findChild(ctx, chatsFolderId, `${chatId}.json`);
    if (chatFile) await drive.deleteById(ctx, chatFile.id);

    // 2. remove library/<chatId> folder
    const libraryId = await drive.ensureSubfolder(ctx, LIBRARY);
    const libChat = await drive.findChild(ctx, libraryId, chatId, drive.FOLDER_MIME);
    if (libChat) await drive.deleteFolder(ctx, libChat.id);

    // 3. update history.json (fresh merge)
    await mergeHistory(ctx, (current) => {
        const next = current.filter(h => String(h.chatId) !== chatId);
        if (next.length === current.length) return { next, changed: false };
        return { next, changed: true };
    });

    // 4. drop recent memories for this chat (fresh merge)
    await updateMemories(ctx, (mem) => {
        const nextRecent = mem.recent.filter(m => m.chatId !== chatId && m.id !== chatId);
        if (nextRecent.length === mem.recent.length) return { changed: false };
        mem.recent = nextRecent;
        return { changed: true };
    });

    // 5. drop cached chat (files expire via TTL)
    ctx.chats.delete(chatId);
    return true;
}

async function ensureHistoryEntry(ctx, chatId, title) {
    const cached = ctx.history.data;
    if (cached) {
        const hit = cached.find(h => String(h.chatId) === chatId);
        if (hit) return hit;
    }
    let entry = null;
    await mergeHistory(ctx, (current) => {
        const hit = current.find(h => String(h.chatId) === chatId);
        if (hit) {
            entry = hit;
            return { next: current, changed: false };
        }
        const added = { chatId, title: title || 'New Chat' };
        entry = added;
        return { next: [...current, added], changed: true };
    });
    return entry;
}

async function renameChat(ctx, chatId, newTitle) {
    const title = String(newTitle || '').trim().slice(0, 120) || 'New Chat';

    // history.json (fresh merge)
    await mergeHistory(ctx, (current) => {
        const exists = current.some(h => String(h.chatId) === chatId);
        const next = exists
            ? current.map(h => String(h.chatId) === chatId ? { ...h, title } : h)
            : [...current, { chatId, title }];
        return { next, changed: true };
    });

    // chats/<chatId>.json (fresh read)
    const chat = await loadChat(ctx, chatId, { fresh: true });
    chat.title = title;
    await saveChat(ctx, chatId, chat);
    return title;
}

// --- library/<chatId>/chat-files.json ---

async function ensureLibraryChat(ctx, chatId) {
    const libraryId = await drive.ensureSubfolder(ctx, LIBRARY);
    return drive.ensureFolder(ctx, libraryId, chatId);
}

async function loadChatFiles(ctx, chatId) {
    const folderId = await ensureLibraryChat(ctx, chatId);
    const files = await drive.readJson(ctx, folderId, 'chat-files.json');
    return { folderId, files: Array.isArray(files) ? files : [] };
}

async function saveChatFiles(ctx, folderId, files) {
    await drive.writeJson(ctx, folderId, 'chat-files.json', files);
    return files;
}

module.exports = {
    dateString,
    recentDateString,
    loadUser,
    saveUser,
    setStarred,
    loadMemories,
    updateMemories,
    saveMemories,
    addMemory,
    removeMemory,
    trimMemories,
    setRecentMemory,
    loadHistory,
    saveHistory,
    mergeHistory,
    loadChatList,
    loadChat,
    saveChat,
    appendTurn,
    setActivePages,
    deleteChat,
    ensureHistoryEntry,
    renameChat,
    ensureLibraryChat,
    loadChatFiles,
    saveChatFiles,
};
