const crypto = require('crypto');
const express = require('express');
const config = require('../lib/config');
const drive = require('../lib/drive');
const stores = require('../lib/stores');
const model = require('../lib/model');
const cache = require('../lib/cache');
const { requireAuth } = require('../lib/auth');

const router = express.Router();

function extFor(fileName, mimeType) {
    const fromName = fileName && fileName.includes('.') ? fileName.split('.').pop() : '';
    if (fromName && /^[a-zA-Z0-9]{1,8}$/.test(fromName)) return fromName.toLowerCase();
    const map = {
        'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
        'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md',
    };
    return map[mimeType] || 'bin';
}

// --- user settings ---
router.get('/loadUser', requireAuth, async (req, res) => {
    try {
        const user = await stores.loadUser(req.ctx);
        res.json({ ...user, githubRepos: config.GITHUB_REPOS });
    } catch (error) {
        console.error('loadUser error:', error);
        res.status(500).json({ error: 'Failed to load user' });
    }
});

router.post('/saveUser', requireAuth, async (req, res) => {
    try {
        const saved = await stores.saveUser(req.ctx, req.body || {});
        res.json(saved);
    } catch (error) {
        console.error('saveUser error:', error);
        res.status(500).json({ error: 'Failed to save user' });
    }
});

// --- star unlock: one-way, flips hasStarred in user.json ---
router.post('/starUnlock', requireAuth, async (req, res) => {
        try {
                const user = await stores.setStarred(req.ctx);
                res.json({ hasStarred: user.hasStarred === true });
        } catch (error) {
                console.error('starUnlock error:', error);
                res.status(500).json({ error: 'Failed to unlock' });
        }
});

// --- branch switcher: persist active page per turn ---
router.post('/setActivePage', requireAuth, async (req, res) => {
        try {
                const chatId = String(req.query.chatId || (req.body && req.body.chatId) || '');
                const activePages = req.body && req.body.activePages;
                if (!chatId) return res.status(400).json({ error: 'chatId required' });
                if (!activePages || typeof activePages !== 'object') return res.status(400).json({ error: 'activePages required' });
                const chat = await stores.setActivePages(req.ctx, chatId, activePages);
                res.json({ activePages: chat.activePages || {} });
        } catch (error) {
                console.error('setActivePage error:', error);
                res.status(500).json({ error: 'Failed to save active page' });
        }
});

// --- chat list ---
router.get('/loadChats', requireAuth, async (req, res) => {
    try {
        const chats = await stores.loadChatList(req.ctx);
        res.json({ chats });
    } catch (error) {
        console.error('loadChats error:', error);
        res.status(500).json({ error: 'Failed to load chats' });
    }
});

// --- single chat ---
router.get('/loadChat', requireAuth, async (req, res) => {
    try {
        const chatId = String(req.query.chatId || '');
        if (!chatId) return res.status(400).json({ error: 'chatId required' });
        const chat = await stores.loadChat(req.ctx, chatId);
        // tool scaffolding (system results + the tool-call assistant rows) never reaches the UI
        res.json({ ...chat, messages: model.filterVisibleMessages(chat.messages), activePages: chat.activePages || {} });
    } catch (error) {
        console.error('loadChat error:', error);
        res.status(500).json({ error: 'Failed to load chat' });
    }
});

// --- file manifest (SSE) ---
router.post('/loadChatFiles', requireAuth, async (req, res) => {
    const chatId = String((req.body && req.body.load) || '');
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    try {
        if (!chatId) {
            res.write('data: ' + JSON.stringify({ type: 'manifest', files: [] }) + '\n\n');
            res.write('data: [DONE]\n\n');
            return res.end();
        }
        const { files } = await stores.loadChatFiles(req.ctx, chatId);
        const manifest = files.map(f => ({
            uploadId: f.uploadId,
            fileName: f.fileName,
            mimeType: f.mimeType,
            hash: f.hash,
        }));
        res.write('data: ' + JSON.stringify({ type: 'manifest', files: manifest }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
    } catch (error) {
        console.error('loadChatFiles error:', error);
        res.write('data: ' + JSON.stringify({ type: 'error', content: 'Failed to load files' }) + '\n\n');
        res.end();
    }
});

// --- binary file fetch ---
router.get('/file', requireAuth, async (req, res) => {
    try {
        const chatId = String(req.query.chatId || '');
        const uploadId = String(req.query.uploadId || '');
        if (!chatId || !uploadId) return res.status(400).json({ error: 'chatId and uploadId required' });

        const ctx = req.ctx;
        const cached = cache.getFile(ctx, uploadId);
        if (cached) {
            res.setHeader('Content-Type', cached.mimeType || 'application/octet-stream');
            res.setHeader('Cache-Control', 'private, max-age=600');
            return res.send(cached.buf);
        }

        const { folderId, files } = await stores.loadChatFiles(ctx, chatId);
        const entry = files.find(f => f.uploadId === uploadId);
        if (!entry) return res.status(404).json({ error: 'File not found' });

        const ext = extFor(entry.fileName, entry.mimeType);
        const storedName = `${entry.uploadId}-${entry.hash}.${ext}`;
        const driveFile = await drive.findChild(ctx, folderId, storedName);
        if (!driveFile) return res.status(404).json({ error: 'File missing on drive' });

        const buf = await drive.readMedia(ctx, driveFile.id);
        cache.putFile(ctx, uploadId, { buf, mimeType: entry.mimeType, fileName: entry.fileName });
        res.setHeader('Content-Type', entry.mimeType || 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.send(buf);
    } catch (error) {
        console.error('file fetch error:', error);
        res.status(500).json({ error: 'Failed to fetch file' });
    }
});

// --- upload ---
router.post('/upload', requireAuth, async (req, res) => {
    try {
        const chatId = String(req.query.chatId || '');
        if (!chatId) return res.status(400).json({ error: 'chatId required' });

        if (!req.files || !req.files.image) {
            return res.status(400).json({ error: 'No file uploaded (field name must be "image").' });
        }
        let uploaded = req.files.image;
        if (!Array.isArray(uploaded)) uploaded = [uploaded];

        const ctx = req.ctx;
        const { folderId, files } = await stores.loadChatFiles(ctx, chatId);

        if (files.length + uploaded.length > config.LIMITS.FILES_PER_CHAT) {
            return res.status(400).json({ error: `Max ${config.LIMITS.FILES_PER_CHAT} files per chat.` });
        }

        const results = [];
        let nextFiles = [...files];

        for (const f of uploaded) {
            const buf = f.data;
            if (buf.length > config.LIMITS.FILE_BYTES) {
                return res.status(400).json({ error: `File ${f.name} exceeds ${config.LIMITS.FILE_BYTES / (1024 * 1024)}MB limit.` });
            }
            const hash = crypto.createHash('sha256').update(buf).digest('hex');

            // dedupe: same content hash already in chat -> reuse uploadId
            const existing = nextFiles.find(e => e.hash === hash);
            if (existing) {
                cache.putFile(ctx, existing.uploadId, { buf, mimeType: existing.mimeType, fileName: existing.fileName });
                results.push({ uploadId: existing.uploadId, fileName: existing.fileName, mimeType: existing.mimeType, hash, duplicate: true });
                continue;
            }

            const uploadId = crypto.randomBytes(12).toString('hex');
            const ext = extFor(f.name, f.mimetype);
            const storedName = `${uploadId}-${hash}.${ext}`;

            await drive.writeBinary(ctx, folderId, storedName, buf, f.mimetype);
            cache.putFile(ctx, uploadId, { buf, mimeType: f.mimetype, fileName: f.name });

            const entry = { uploadId, fileName: f.name, mimeType: f.mimetype, hash };
            nextFiles.push(entry);
            results.push({ uploadId, fileName: f.name, mimeType: f.mimetype, hash });
        }

        await stores.saveChatFiles(ctx, folderId, nextFiles);
        res.json({ files: results });
    } catch (error) {
        console.error('upload error:', error);
        res.status(500).json({ error: error.message || 'Upload failed' });
    }
});

// --- rename ---
router.post('/rename', requireAuth, async (req, res) => {
    try {
        const chatId = String(req.query.chatId || (req.body && req.body.chatId) || '');
        const newTitle = String(req.query.newTitle || (req.body && req.body.newTitle) || '');
        if (!chatId) return res.status(400).json({ error: 'chatId required' });
        const title = await stores.renameChat(req.ctx, chatId, newTitle);
        res.json({ chatId, title });
    } catch (error) {
        console.error('rename error:', error);
        res.status(500).json({ error: 'Failed to rename chat' });
    }
});

// --- delete chat ---
router.post('/deleteChat', requireAuth, async (req, res) => {
    try {
        const chatId = String(req.query.chatId || (req.body && req.body.chatId) || '');
        if (!chatId) return res.status(400).json({ error: 'chatId required' });
        await stores.deleteChat(req.ctx, chatId);
        res.json({ success: true });
    } catch (error) {
        console.error('deleteChat error:', error);
        res.status(500).json({ error: 'Failed to delete chat' });
    }
});

// --- import chat (fills gap left by blob import being removed) ---
router.post('/importChat', requireAuth, async (req, res) => {
        try {
                const { chatId, title, messages } = req.body || {};
                if (!chatId || !Array.isArray(messages)) return res.status(400).json({ error: 'chatId and messages required' });
                const cleanTitle = String(title || 'Imported Chat').slice(0, 120);
                const normalized = messages.map(m => ({
                        id: m.id || crypto.randomUUID(),
                        role: m.role === 'assistant' ? 'assistant' : m.role === 'think' ? 'think' : m.role === 'system' ? 'system' : 'user',
                        content: String(m.content ?? ''),
                        model: m.model || '',
                        ...(m.hasFile ? { hasFile: m.hasFile } : {}),
                        ...(m.memoryStatus ? { memoryStatus: m.memoryStatus } : {}),
                }));
                await stores.ensureHistoryEntry(req.ctx, chatId, cleanTitle);
                // cache-first: import = replace messages/title in the chat cache, write cache
                const prev = req.ctx.chats.get(chatId)?.data || {};
                await stores.saveChat(req.ctx, chatId, { ...prev, title: cleanTitle, messages: normalized, activePages: {} });
                res.json({ chatId, title: cleanTitle });
        } catch (error) {
                console.error('importChat error:', error);
                res.status(500).json({ error: 'Failed to import chat' });
        }
});

// --- memories ---
router.get('/loadMemory', requireAuth, async (req, res) => {
    try {
        const memories = await stores.loadMemories(req.ctx);
        res.json({ memories: memories.user || [] });
    } catch (error) {
        console.error('loadMemory error:', error);
        res.status(500).json({ error: 'Failed to load memories' });
    }
});

router.post('/deleteMem', requireAuth, async (req, res) => {
    try {
        const memory = String((req.body && req.body.memory) || '');
        if (!memory) return res.status(400).json({ error: 'memory required' });
        const ctx = req.ctx;
        await stores.updateMemories(ctx, (fresh) => {
                const before = fresh.user.length;
                fresh.user = stores.removeMemory(fresh.user, memory);
                return { changed: fresh.user.length !== before };
        });
        res.json({ success: true });
    } catch (error) {
        console.error('deleteMem error:', error);
        res.status(500).json({ error: 'Failed to delete memory' });
    }
});

module.exports = router;
