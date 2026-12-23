const crypto = require('crypto');
const pako = require('pako');
const drive = require('./drive');
const stores = require('./stores');
const cache = require('./cache');

const OLD_BLOB = 'chatbuddy_data.bin';
const MARKER = 'migration.json';

function extFor(mimeType, fileName) {
    const fromName = fileName && fileName.includes('.') ? fileName.split('.').pop() : '';
    if (fromName && /^[a-zA-Z0-9]{1,8}$/.test(fromName)) return fromName.toLowerCase();
    const map = {
        'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
        'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md',
    };
    return map[mimeType] || 'bin';
}

async function run(ctx) {
    return cache.withLock(ctx, 'migration', async () => {
        const rootId = await drive.ensureRoot(ctx);

        // already migrated? (marker or new data already present)
        const marker = await drive.readJson(ctx, rootId, MARKER);
        if (marker && marker.done) return false;

        const historyFile = await drive.findChild(ctx, rootId, 'history.json');
        if (historyFile) {
            // new layout already in use, no migration needed
            await drive.writeJson(ctx, rootId, MARKER, { done: true, at: new Date().toISOString(), skipped: true });
            return false;
        }

        const blobFile = await drive.findChild(ctx, rootId, OLD_BLOB);
        if (!blobFile) {
            // nothing to migrate
            await drive.writeJson(ctx, rootId, MARKER, { done: true, at: new Date().toISOString(), empty: true });
            return false;
        }

        let blob;
        try {
            const raw = await drive.readMedia(ctx, blobFile.id);
            blob = JSON.parse(pako.ungzip(raw, { to: 'string' }));
        } catch (e) {
            console.error('migration: failed to read old blob:', e.message);
            return false;
        }

        const sessions = Array.isArray(blob.chatSessions) ? blob.chatSessions : [];
        const thinking = blob.thinkingProcesses || {};
        const imageMap = Array.isArray(blob.messageImageMap) ? blob.messageImageMap : [];

        // group recoverable image data by message id
        const imagesByMsg = new Map();
        for (const entry of imageMap) {
            if (!entry || !entry.base64Data) continue;
            const key = String(entry.id);
            if (!imagesByMsg.has(key)) imagesByMsg.set(key, []);
            imagesByMsg.get(key).push(entry);
        }

        const history = [];
        const now = new Date();

        for (const session of sessions) {
            const chatId = String(session.chatID || '');
            if (!chatId) continue;
            const rawChat = Array.isArray(session.chat) ? session.chat : [];
            if (rawChat.length === 0) continue;

            // normalize messages + attach think entries before matching assistant
            const thinks = Array.isArray(thinking[chatId]) ? thinking[chatId] : [];
            const thinkByMsg = new Map(thinks.map(t => [String(t.id), t.content]));

            const messages = [];
            const pendingFiles = [];

            for (const m of rawChat) {
                const id = String(m.id);
                if (m.role === 'assistant') {
                    const thought = thinkByMsg.get(id);
                    if (thought) {
                        messages.push({ id: crypto.randomUUID(), role: 'think', content: thought, model: m.model || '', forMessage: id });
                    }
                }
                const norm = {
                    id,
                    role: m.role === 'assistant' ? 'assistant' : m.role === 'think' ? 'think' : 'user',
                    content: String(m.content ?? ''),
                    model: m.model || '',
                };
                if (m.memoryStatus) norm.memoryStatus = m.memoryStatus;
                if (Array.isArray(m.hasFile) && m.hasFile.length > 0) norm.hasFile = m.hasFile;

                // recover base64 images into Drive
                if (norm.role === 'user' && imagesByMsg.has(id)) {
                    for (const img of imagesByMsg.get(id)) {
                        pendingFiles.push({ msg: norm, entry: img });
                    }
                }
                messages.push(norm);
            }

            const title = String(session.title || 'New Chat').slice(0, 120);

            // write library files for recovered images
            if (pendingFiles.length > 0) {
                try {
                    const folderId = await stores.ensureLibraryChat(ctx, chatId);
                    const { files } = await stores.loadChatFiles(ctx, chatId);
                    let nextFiles = [...files];
                    for (const { msg, entry } of pendingFiles) {
                        let buf;
                        try {
                            buf = Buffer.from(entry.base64Data, 'base64');
                        } catch (e) { continue; }
                        if (!buf || buf.length === 0) continue;
                        const hash = crypto.createHash('sha256').update(buf).digest('hex');
                        const existing = nextFiles.find(f => f.hash === hash);
                        let uploadId;
                        if (existing) {
                            uploadId = existing.uploadId;
                        } else {
                            uploadId = crypto.randomBytes(12).toString('hex');
                            const mime = entry.mimeType || 'image/jpeg';
                            const ext = extFor(mime, entry.fileName);
                            const fileName = entry.fileName || `image-${uploadId.slice(0, 6)}.${ext}`;
                            await drive.writeBinary(ctx, folderId, `${uploadId}-${hash}.${ext}`, buf, mime);
                            nextFiles.push({ uploadId, fileName, mimeType: mime, hash });
                        }
                        if (!Array.isArray(msg.hasFile)) msg.hasFile = [];
                        if (!msg.hasFile.includes(uploadId)) msg.hasFile.push(uploadId);
                    }
                    await stores.saveChatFiles(ctx, folderId, nextFiles);
                } catch (e) {
                    console.error(`migration: file recovery failed for ${chatId}:`, e.message);
                }
            }

            await stores.saveChat(ctx, chatId, { title, messages });
            history.push({ chatId, title });
        }

        // memories
        const userMem = (Array.isArray(blob.memories) ? blob.memories : [])
            .filter(m => typeof m === 'string' && m.trim())
            .map(content => ({ content: content.trim(), saveDate: stores.dateString(now) }));

        const recentMem = (Array.isArray(blob.tempMemories) ? blob.tempMemories : [])
            .filter(m => m && typeof m.memory === 'string' && m.memory.trim())
            .map(m => ({ content: m.memory.trim(), saveDate: stores.recentDateString(now), chatId: String(m.id || '') }));

        await stores.saveMemories(ctx, { user: userMem, recent: recentMem });

        // user settings
        await stores.saveUser(ctx, {
            nickname: blob.userNickname || '',
            cInstruction: blob.systemPrompt || '',
            key: blob.apiKey || '',
            baseUrl: blob.customEndpointUrl || '',
            model: blob.customBasicModel || '',
            webSearch: false,
            tinyfishKey: '',
            });

        // history (written last, only once chats are in place)
        await stores.saveHistory(ctx, history);

        // mark done, keep old blob for recovery
        await drive.writeJson(ctx, rootId, MARKER, {
            done: true,
            at: now.toISOString(),
            chats: history.length,
            memories: userMem.length,
            recentMemories: recentMem.length,
        });

        console.log(`migration complete: ${history.length} chats, ${userMem.length} memories, ${recentMem.length} recent`);
        return true;
    });
}

module.exports = { run };
