const config = require('./config');
const drive = require('./drive');
const cache = require('./cache');

const DAY = 24 * 60 * 60 * 1000;

// directory names
const ROOT = null; // resolved via drive.ensureRoot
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
const DEFAULT_USER = { nickname: '', cInstruction: '', key: '', baseUrl: '', model: '' };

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

async function saveUser(ctx, user) {
    const rootId = await drive.ensureRoot(ctx);
    const clean = {
        nickname: user.nickname || '',
        cInstruction: user.cInstruction || '',
        key: user.key || '',
        baseUrl: user.baseUrl || '',
        model: user.model || '',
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

// stitched chat list: history titles + /chats lastModified
async function loadChatList(ctx) {
    const rootId = await drive.ensureRoot(ctx);
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);

    const [history, chatFiles] = await Promise.all([
        loadHistory(ctx),
        drive.listChildren(ctx, chatsFolderId),
    ]);

    const lastUpdatedMap = new Map();
    for (const f of chatFiles) {
        if (!f.name || !f.name.endsWith('.json')) continue;
        const id = f.name.slice(0, -5);
        lastUpdatedMap.set(id, f.modifiedTime || null);
    }

    const list = history.map(entry => ({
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

// --- chats/<chatId>.json : {chatID, title, messages:[...]} ---

async function loadChat(ctx, chatId) {
    const cached = ctx.chats.get(chatId);
    if (cached && cache.now() - cached.at < config.TTL.CHAT) return cached.data;

    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);
    const chat = await drive.readJson(ctx, chatsFolderId, `${chatId}.json`);
    const data = chat && Array.isArray(chat.messages) ? chat : { chatID: chatId, title: 'New Chat', messages: [] };
    ctx.chats.set(chatId, { data, at: cache.now() });
    return data;
}

async function saveChat(ctx, chatId, chat) {
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);
    const payload = { chatID: chatId, title: chat.title || 'New Chat', messages: chat.messages || [] };
    await drive.writeJson(ctx, chatsFolderId, `${chatId}.json`, payload);
    ctx.chats.set(chatId, { data: payload, at: cache.now() });
    return payload;
}

async function deleteChat(ctx, chatId) {
    const rootId = await drive.ensureRoot(ctx);
    const chatsFolderId = await drive.ensureSubfolder(ctx, CHATS);

    // 1. remove chat file
    const chatFile = await drive.findChild(ctx, chatsFolderId, `${chatId}.json`);
    if (chatFile) await drive.deleteById(ctx, chatFile.id);

    // 2. remove library/<chatId> folder
    const libraryId = await drive.ensureSubfolder(ctx, LIBRARY);
    const libChat = await drive.findChild(ctx, libraryId, chatId, drive.FOLDER_MIME);
    if (libChat) await drive.deleteFolder(ctx, libChat.id);

    // 3. update history.json
    const history = await loadHistory(ctx);
    const next = history.filter(h => h.chatId !== chatId);
    if (next.length !== history.length) await saveHistory(ctx, next);

    // 4. drop recent memories for this chat
    const memories = await loadMemories(ctx);
    const recent = memories.recent.filter(m => m.chatId !== chatId && m.id !== chatId);
    if (recent.length !== memories.recent.length) {
        await saveMemories(ctx, { ...memories, recent });
    }

    // 5. drop cached chat (files expire via TTL)
    ctx.chats.delete(chatId);

    // 6. remove from cached history response
    if (ctx.history.data) {
        ctx.history.data = ctx.history.data.filter(h => h.chatId !== chatId);
    }
    return true;
}

async function ensureHistoryEntry(ctx, chatId, title) {
    const history = await loadHistory(ctx);
    const entry = history.find(h => h.chatId === chatId);
    if (entry) return entry;
    const next = [...history, { chatId, title: title || 'New Chat' }];
    await saveHistory(ctx, next);
    return next[next.length - 1];
}

async function renameChat(ctx, chatId, newTitle) {
    const title = String(newTitle || '').trim().slice(0, 120) || 'New Chat';

    // history.json
    const history = await loadHistory(ctx);
    const exists = history.some(h => h.chatId === chatId);
    const nextHistory = exists
        ? history.map(h => h.chatId === chatId ? { ...h, title } : h)
        : [...history, { chatId, title }];
    await saveHistory(ctx, nextHistory);

    // chats/<chatId>.json
    const chat = await loadChat(ctx, chatId);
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
    loadMemories,
    saveMemories,
    addMemory,
    removeMemory,
    trimMemories,
    setRecentMemory,
    loadHistory,
    saveHistory,
    loadChatList,
    loadChat,
    saveChat,
    deleteChat,
    ensureHistoryEntry,
    renameChat,
    ensureLibraryChat,
    loadChatFiles,
    saveChatFiles,
};
