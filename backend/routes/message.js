const crypto = require('crypto');
const express = require('express');
const config = require('../lib/config');
const drive = require('../lib/drive');
const stores = require('../lib/stores');
const cache = require('../lib/cache');
const model = require('../lib/model');
const search = require('../lib/search');
const chatTree = require('../lib/chatTree');
const { requireAuth, fetchProfile } = require('../lib/auth');

// const fs = require('fs');

const router = express.Router();
const NL = String.fromCharCode(10);

function extFor(fileName, mimeType) {
    const fromName = fileName && fileName.includes('.') ? fileName.split('.').pop() : '';
    if (fromName && /^[a-zA-Z0-9]{1,8}$/.test(fromName)) return fromName.toLowerCase();
    const map = {
        'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
        'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md',
    };
    return map[mimeType] || 'bin';
}

// History truncation: keep most recent messages within a character budget
const HISTORY_CHAR_LIMIT = 29000 * 4;
const HISTORY_OVERFLOW_TOLERANCE = 0.05; // allow the first user msg to overflow by <= 5%
const HISTORY_TRUNCATED_MARKER = '<system> history context truncated </system>';

const getTruncatedHistory = (fullHistory, limit) => {
        const history = Array.isArray(fullHistory) ? fullHistory : [];
        const overflowLimit = limit * (1 + HISTORY_OVERFLOW_TOLERANCE);

        let truncatedHistory = [];
        let currentChars = 0;
        let truncatedAtUser = false;

        for (let i = history.length - 1; i >= 0; i--) {
                const message = history[i];
                const messageChars = String(message.content || '').length;

                if (currentChars + messageChars > limit) {
                        if (message.role === 'user') {
                                if (currentChars + messageChars <= overflowLimit) {
                                        // First user message overflows by <= 5% — keep it anyway
                                        truncatedHistory.unshift(message);
                                        currentChars += messageChars;
                                } else {
                                        // First user message overflows too much — drop it, leave a marker
                                        truncatedAtUser = true;
                                }
                        }
                        break;
                }

                truncatedHistory.unshift(message);
                currentChars += messageChars;
        }

        // Never let the history start with a non-user message
        while (truncatedHistory.length > 0 && truncatedHistory[0].role !== 'user') {
                truncatedHistory.shift();
        }

        // History was cut at a user message (or got emptied) — signal truncation to the model
        if (truncatedAtUser) {
                truncatedHistory.unshift({ role: 'user', content: HISTORY_TRUNCATED_MARKER });
        } else if (truncatedHistory.length === 0 && history.length > 0) {
                truncatedHistory.unshift({ role: 'user', content: HISTORY_TRUNCATED_MARKER });
        }

        return truncatedHistory;
};

// resolve file buffers for a set of uploadIds (cache -> drive)
async function loadFileMap(ctx, chatId, uploadIds) {
    const fileMap = {};
    if (!uploadIds || uploadIds.length === 0) return fileMap;

    let chatFiles = null;
    let folderId = null;
    for (const uploadId of uploadIds) {
        const cached = cache.getFile(ctx, uploadId);
        if (cached) {
            fileMap[uploadId] = { buf: cached.buf, mimeType: cached.mimeType, fileName: cached.fileName };
            continue;
        }
        if (!chatFiles) {
            const res = await stores.loadChatFiles(ctx, chatId);
            folderId = res.folderId;
            chatFiles = res.files;
        }
        const entry = chatFiles.find(f => f.uploadId === uploadId);
        if (!entry) continue;
        const ext = extFor(entry.fileName, entry.mimeType);
        const storedName = `${entry.uploadId}-${entry.hash}.${ext}`;
        const driveFile = await drive.findChild(ctx, folderId, storedName);
        if (!driveFile) continue;
        const buf = await drive.readMedia(ctx, driveFile.id);
        cache.putFile(ctx, uploadId, { buf, mimeType: entry.mimeType, fileName: entry.fileName });
        fileMap[uploadId] = { buf, mimeType: entry.mimeType, fileName: entry.fileName };
    }
    return fileMap;
}

function attachFilesToOpenAIMessages(openAIMessages, sourceRefs, fileMap) {
    // openAIMessages[i] was built from sourceRefs[i]
    for (let i = 1; i < openAIMessages.length; i++) {
        const convMsg = sourceRefs[i];
        if (!convMsg || convMsg.role !== 'user') continue;
        const ids = Array.isArray(convMsg.hasFile) ? convMsg.hasFile : null;
        if (!ids || ids.length === 0) continue;

        const fileTags = [];
        const contentParts = [];
        for (const uploadId of ids) {
            const file = fileMap[uploadId];
            if (!file) continue;
            const mime = file.mimeType || 'application/octet-stream';
            const isTextual = mime.startsWith('text/');
            if (isTextual) {
                const decoded = file.buf.toString('utf-8');
                fileTags.push('<file> ' + file.fileName + '. contents:' + NL + decoded + NL + '</file>');
            } else if (mime.startsWith('image/')) {
                fileTags.push('<file> ' + file.fileName + ' attached to multimodal part </file>');
                contentParts.push({
                    type: 'image_url',
                    image_url: { url: 'data:' + mime + ';base64,' + file.buf.toString('base64') }
                });
            } else {
                fileTags.push('<file> ' + file.fileName + ' attached </file>');
            }
        }

        let text = openAIMessages[i].content;
        if (Array.isArray(text)) text = text.map(p => p.text || '').join('');
        if (fileTags.length > 0) {
            text = fileTags.join(NL) + NL + text;
        }
        if (contentParts.length > 0) {
            openAIMessages[i] = { role: 'user', content: [{ type: 'text', text }, ...contentParts] };
        } else {
            openAIMessages[i] = { role: 'user', content: text };
        }
    }
}

router.post('/message', requireAuth, async (req, res) => {
    const chatId = String(req.query.chatId || (req.body && req.body.chatId) || '');
    const { message, promptId, files, model: modelChoice, modelIndex, zoneInfo, turnId: reqTurnId, pageKind } = req.body || {};

    if (!chatId) return res.status(400).json({ error: 'chatId required' });
    if (!message || !String(message).trim()) return res.status(400).json({ error: 'message required' });
    if (!promptId) return res.status(400).json({ error: 'promptId required' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const write = (obj) => res.write('data: ' + JSON.stringify(obj) + NL + NL);

    const ctx = req.ctx;
    let finished = false;

    try {
        await cache.withLock(ctx, 'chat:' + chatId, async () => {
            const chat = await stores.loadChat(ctx, chatId);
            const user = await stores.loadUser(ctx);
            const devMode = (req.body && req.body.developerMode === true) || user.developerMode === true;
            const memories = await stores.loadMemories(ctx);

            let profileName = '';
            try {
                if (!ctx.profile.data) {
                    ctx.profile = { data: await fetchProfile(ctx.auth), at: Date.now() };
                }
                profileName = ctx.profile.data.name || '';
            } catch (e) { /* profile optional */ }

            // --- branch tree: nothing is ever sliced; edit/regen appends a new page ---
            const rows = Array.isArray(chat.messages) ? chat.messages : [];
            const activePages = (req.body && req.body.activePages && typeof req.body.activePages === 'object')
                ? { ...(chat.activePages || {}), ...req.body.activePages }
                : (chat.activePages || {});

            const wantsBranch = pageKind === 'edit' || pageKind === 'regen';
            const turnId = String(reqTurnId || promptId || '');
            const turnUser = wantsBranch ? rows.find(r => r.role === 'user' && r.turnId === turnId) : null;
            const isBranch = !!(wantsBranch && turnUser);

            const reqPgroup = (req.body && req.body.pgroup !== undefined && req.body.pgroup !== null) ? Number(req.body.pgroup) : null;
            if (isBranch) {
                // regens are capped per prompt group; edits across the whole turn
                const counts = chatTree.pageCounts(rows, turnId, pageKind === 'regen' ? reqPgroup : null);
                const unlocked = user.hasStarred === true;
                const B = config.LIMITS.BRANCH;
                const limit = pageKind === 'edit'
                    ? (unlocked ? B.EDIT_UNLOCKED : B.EDIT_FREE)
                    : (unlocked ? B.REGEN_UNLOCKED : B.REGEN_FREE);
                const used = pageKind === 'edit' ? counts.edits : counts.regens;
                if (used >= limit) {
                    write({ type: 'limit', content: { kind: pageKind, limit, unlocked } });
                    res.write('data: [DONE]\n\n');
                    res.end();
                    finished = true;
                    return;
                }
            }

            // base history: the chain from the root down to the parent page
            let parent = null;
            if (isBranch) {
                parent = turnUser.parent || null;
            } else {
                const { path } = chatTree.activePath(rows, activePages);
                const last = [...path].reverse().find(r => r && r.turnId && r.page);
                parent = last ? chatTree.pageKey(last.turnId, last.page) : null;
            }
            const baseMessages = parent ? chatTree.chainFromPage(rows, parent) : [];

            const page = isBranch ? chatTree.nextPage(rows, turnId) : 1;

            const userMessage = {
                id: chatTree.userIdFor(turnId, page),
                turnId,
                page,
                parent,
                kind: isBranch ? pageKind : 'new',
                pgroup: (isBranch && pageKind === 'regen' && reqPgroup) ? reqPgroup : page,
                role: 'user',
                content: String(message),
                model: modelChoice || '',
                hasFile: Array.isArray(files) && files.length > 0 ? files : null,
            };

            const conversation = [...getTruncatedHistory(baseMessages, HISTORY_CHAR_LIMIT), userMessage];

            // resolve file buffers (current + any referenced in history)
            const allIds = new Set();
            for (const m of conversation) {
                if (Array.isArray(m.hasFile)) m.hasFile.forEach(id => allIds.add(id));
            }
            const fileMap = await loadFileMap(ctx, chatId, [...allIds]);

            // web tools only when the user toggled web search ON and supplied a TinyFish key
            const tinyfishKey = String(user.tinyfishKey || '').trim();
            const webSearchEnabled = user.webSearch === true && tinyfishKey.length > 0;

            const built = model.buildOpenAIMessages(conversation, {
                user,
                memories,
                profileName,
                chatId,
                zoneInfo,
                now: new Date(),
                webSearch: webSearchEnabled,
                developerMode: devMode,
            });
            const openAIMessages = built.messages;
            attachFilesToOpenAIMessages(openAIMessages, built.sourceRefs, fileMap);

            const endpointUrl = (user.baseUrl || '').trim();
            const selectedModel = (user.model || modelChoice || '').trim();
            if (!endpointUrl) throw new Error('Endpoint URL not configured.');
            if (!selectedModel) throw new Error('Model not configured.');

            const requestUrl = (endpointUrl.endsWith('/') ? endpointUrl.slice(0, -1) : endpointUrl) + '/chat/completions';
            const headers = { 'Content-Type': 'application/json' };
            if (user.key && user.key.trim()) headers['Authorization'] = 'Bearer ' + user.key.trim();

            const reasoningEffort = (modelIndex === 0 ? 'none' : 'high');

            // --- web tool loop: [search: ...] / [scrape: ...], up to MAX_ROUNDS per turn ---
            const S = config.SEARCH;
            const loopMessages = [];   // persisted rows: think / assistant(tool) / system(result) ...
            let toolRounds = 0;
            let fullResponse = '';
            let fullThought = '';
            let lastRoundThought = '';
            let parsed = { visible: '', tags: [], added: [], removed: [], title: '', temp: '' };

            // hold back the earliest piece that is (or may still become) a tag — never release a held
            // tag just because a later '[' (e.g. a markdown link) shows up in the stream
            const holdIndex = (buf) => model.findHoldIndex(buf);

            // one streaming round against the upstream model
            const streamRound = async (msgs) => {
                // Debug
                // fs.writeFileSync('debugContext.json', JSON.stringify(msgs, null, 4));
                const upstream = await fetch(requestUrl, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ model: selectedModel, messages: msgs, stream: true, reasoning_effort: reasoningEffort }),
                });
                if (!upstream.ok) {
                    const errText = await upstream.text();
                    throw new Error('Model API error (' + upstream.status + '): ' + errText);
                }

                let roundText = '';
                let roundThought = '';
                let tail = '';
                let buffer = '';
                let thoughtSepSent = false;

                const release = (text) => {
                    if (!text) return;
                    write({ type: 'token', content: text });
                    roundText += text;
                };
                const drain = () => {
                    const hold = holdIndex(tail);
                    if (hold > 0) {
                        release(tail.slice(0, hold));
                        tail = tail.slice(hold);
                    }
                };

                for await (const chunk of upstream.body) {
                    buffer += Buffer.from(chunk).toString('utf-8');
                    let nl;
                    while ((nl = buffer.indexOf(NL)) !== -1) {
                        const line = buffer.slice(0, nl).trim();
                        buffer = buffer.slice(nl + 1);
                        if (!line.startsWith('data:')) continue;
                        const data = line.slice(5).trim();
                        if (data === '[DONE]') { nl = -1; break; }
                        try {
                            const json = JSON.parse(data);
                            const delta = json.choices?.[0]?.delta?.content || json.choices?.[0]?.message?.content || '';
                            const reasoning = json.choices?.[0]?.delta?.reasoning_content || json.choices?.[0]?.delta?.reasoning || '';
                            if (reasoning) {
                                // separate this round's thinking from earlier rounds in the live stream
                                // (the stored think rows stay clean; reload merges them with '\n\n')
                                if (fullThought && !thoughtSepSent) {
                                    thoughtSepSent = true;
                                    write({ type: 'thought', content: '\n\n' });
                                }
                                roundThought += reasoning;
                                write({ type: 'thought', content: reasoning });
                            }
                            if (delta) {
                                tail += delta;
                                drain();
                            }
                        } catch (e) { /* ignore malformed */ }
                    }
                }
                return { roundText, roundThought, tail };
            };

            for (; ;) {
                const res = await streamRound(openAIMessages);
                fullThought += res.roundThought;
                lastRoundThought = res.roundThought;

                const scan = model.parseToolCalls(res.tail);
                const useTools = webSearchEnabled && scan.calls.length > 0 && toolRounds < S.MAX_ROUNDS;

                if (!useTools) {
                    // final answer: strip leftover tool tags (search off / round cap), keep the rest
                    const cleanTail = scan.firstIndex === -1 ? res.tail : res.tail.replace(/[\[<](search|scrape)[:=][^\]>]*[\]>]/gi, '');
                    parsed = model.parseTags(cleanTail);
                    if (parsed.visible) {
                        write({ type: 'token', content: parsed.visible });
                        res.roundText += parsed.visible;
                    }
                    fullResponse += res.roundText;
                    break;
                }

                // tool round: prose before the tag was already streamed while the tag was held;
                // the tag + anything after it is binned
                const roundVisible = model.parseTags(scan.visible).visible;
                fullResponse += res.roundText;

                if (res.roundThought) {
                    loopMessages.push({ id: crypto.randomUUID(), turnId, page, role: 'think', content: res.roundThought, model: modelChoice || selectedModel, forMessage: null });
                }

                const tagText = scan.calls.map(c => '[' + c.name + ': ' + c.raw + ']').join(' ');
                const toolAssistant = {
                    id: crypto.randomUUID(),
                    turnId, page,
                    role: 'assistant',
                    content: (roundVisible ? roundVisible + NL : '') + tagText,
                    model: modelChoice || selectedModel,
                };
                loopMessages.push(toolAssistant);
                openAIMessages.push({ role: 'assistant', content: toolAssistant.content });

                const results = [];
                for (const call of scan.calls) {
                    try {
                        results.push(await search.runTool(call.name, call.args, call.raw, tinyfishKey));
                    } catch (e) {
                        results.push('<tool_error> ' + String(e.message || 'tool failed') + ' </tool_error>');
                    }
                }
                toolRounds++;

                let block = results.join(NL);
                if (toolRounds >= S.MAX_ROUNDS) block += NL + S.EXHAUSTED_NOTE;

                loopMessages.push({ id: crypto.randomUUID(), turnId, page, role: 'system', content: block, model: modelChoice || selectedModel });
                openAIMessages.push({ role: 'user', content: '<user> ' + block + ' </user>' });
            }

            // one memory op per turn: find the last memory op applied in this turn
            // (any page — regen/edit/assistant-edit) so the new op overrides it
            let prevMemOps = null;
            let prevMemPage = -1;
            for (const r of rows) {
                if (!r || r.role !== 'assistant' || r.turnId !== turnId) continue;
                if (!Array.isArray(r.memoryOps) || r.memoryOps.length === 0) continue;
                const p = Number(r.page) || 0;
                if (p >= prevMemPage) { prevMemPage = p; prevMemOps = r.memoryOps; }
            }

            // memory diff applied against a FRESH read so parallel devices don't clobber each other
            let payloads = [];
            let changed = false;
            let hasNewOp = false;
            // developer mode: memory related features are unavailable, skip memory diff writes
            if (!devMode) {
                await stores.updateMemories(ctx, (fresh) => {
                    const result = model.applyMemoryDiff(fresh, parsed.added, parsed.removed, parsed.title, parsed.temp, chatId, prevMemOps);
                    payloads = result.payloads;
                    changed = result.changed;
                    hasNewOp = result.hasNewOp;
                    return { changed: result.changed };
                });
            }

            // build assistant message — page-scoped id (turnId::page-N::a)
            const assistantId = chatTree.assistantIdFor(turnId, page);

            // every think row of this turn points at the final answer (frontend groups by it)
            if (lastRoundThought) {
                loopMessages.push({ id: crypto.randomUUID(), turnId, page, role: 'think', content: lastRoundThought, model: modelChoice || selectedModel, forMessage: assistantId });
            }
            for (const m of loopMessages) {
                if (m.role === 'think' && !m.forMessage) m.forMessage = assistantId;
            }
            const permChanged = payloads.some(p => ['remember', 'forget', 'update'].includes(p.action));
            const tempChanged = payloads.some(p => p.action === 'temp');
            const memoryStatus = permChanged && tempChanged ? 'both' : permChanged ? 'permanent' : tempChanged ? 'temporary' : null;

            const assistantMessage = {
                id: assistantId,
                turnId, page,
                role: 'assistant',
                content: JSON.stringify({
                    action: payloads[0]?.action || 'none',
                    target: payloads[0]?.target || [],
                    title: parsed.title || '',
                    response: fullResponse,
                }),
                model: modelChoice || selectedModel,
                memoryStatus,
                // applied memory ops so a later regen/edit of this turn can override them
                memoryOps: hasNewOp ? payloads.filter(p => p && p.action !== 'none') : null,
                };

            // loop rows already carry the think blocks for this turn
            const thinkMessage = loopMessages.length === 0 && fullThought
                ? { id: crypto.randomUUID(), turnId, page, role: 'think', content: fullThought, model: modelChoice || selectedModel, forMessage: assistantId }
                : null;

            const nextTitle = parsed.title ? String(parsed.title).slice(0, 120) : (chat.title || 'New Chat');

            // PERSIST BEFORE DONE (delta write: fresh read + append the new page; never slices)
            await stores.ensureHistoryEntry(ctx, chatId, nextTitle);
            await stores.appendTurn(ctx, chatId, {
                userMessage,
                thinkMessage,
                assistantMessage,
                loopMessages,
                title: nextTitle,
                titleOverride: parsed.title ? String(parsed.title).slice(0, 120) : null,
                activePages: { ...activePages, [turnId]: page },
            });

            // send helper payloads then done
            for (const payload of payloads) {
                write({ type: 'helper', content: JSON.stringify(payload) });
            }
            write({ type: 'done', content: { assistantId, title: nextTitle, content: assistantMessage.content, model: assistantMessage.model, memoryStatus, turnId, page, parent, kind: userMessage.kind, userId: userMessage.id, activePages: { ...activePages, [turnId]: page } } });
            res.write('data: [DONE]\n\n');
            res.end();
            finished = true;
        });
    } catch (error) {
        console.error('message error:', error);
        if (!finished) {
            write({ type: 'error', content: error.message || 'An error occurred.' });
            res.write('data: [DONE]\n\n');
            res.end();
        }
    }
});

// --- manual assistant response edit: append a new page (same tree logic as regen) ---
router.post('/editResponse', requireAuth, async (req, res) => {
        const chatId = String(req.query.chatId || (req.body && req.body.chatId) || '');
        const { turnId, page: srcPage, content } = req.body || {};
        if (!chatId) return res.status(400).json({ error: 'chatId required' });
        if (!turnId) return res.status(400).json({ error: 'turnId required' });
        if (typeof content !== 'string' || !content.trim()) return res.status(400).json({ error: 'content required' });
        try {
                const ctx = req.ctx;
                let result = null;
                await cache.withLock(ctx, 'chat:' + chatId, async () => {
                        // cache-first: no Drive round-trip before ack
                        const cachedChat = ctx.chats.get(chatId)?.data;
                        const chat = cachedChat || await stores.loadChat(ctx, chatId);
                        const user = await stores.loadUser(ctx);
                        const rows = Array.isArray(chat.messages) ? chat.messages : [];

                        // manual assistant edits share the prompt-edit quota (x/y limit)
                        const counts = chatTree.pageCounts(rows, turnId, null);
                        const unlocked = user.hasStarred === true;
                        const B = config.LIMITS.BRANCH;
                        const limit = unlocked ? B.EDIT_UNLOCKED : B.EDIT_FREE;
                        if (counts.edits >= limit) {
                                result = { limit: { kind: 'edit', limit, unlocked } };
                                return;
                        }

                        const srcUser = rows.find(r => r.role === 'user' && r.turnId === turnId && (srcPage === undefined || srcPage === null || r.page === Number(srcPage)))
                                || rows.find(r => r.role === 'user' && r.turnId === turnId);
                        if (!srcUser) throw new Error('Turn not found');

                        const newPage = chatTree.nextPage(rows, turnId);
                        // share the prompt group like a regen: no user-bubble prompt switcher,
                        // the branch shows as an assistant response variant instead
                        const pgroup = chatTree.pgroupOf(srcUser);
                        const parent = srcUser.parent || null;
                        const srcAssistant = rows.find(r => r.id === chatTree.assistantIdFor(turnId, srcUser.page))
                                || rows.find(r => r.role === 'assistant' && r.turnId === turnId && r.page === srcUser.page);

                        const userMessage = {
                                id: chatTree.userIdFor(turnId, newPage),
                                turnId,
                                page: newPage,
                                parent,
                                kind: 'assistant-edit',
                                pgroup,
                                role: 'user',
                                content: srcUser.content,
                                model: srcUser.model || '',
                                hasFile: Array.isArray(srcUser.hasFile) && srcUser.hasFile.length > 0 ? srcUser.hasFile : null,
                        };
                        const assistantMessage = {
                                id: chatTree.assistantIdFor(turnId, newPage),
                                turnId,
                                page: newPage,
                                role: 'assistant',
                                content: JSON.stringify({ action: 'none', target: [], title: '', response: content }),
                                model: (srcAssistant && srcAssistant.model) || srcUser.model || '',
                                memoryStatus: null,
                        };

                        const activePages = { ...(chat.activePages || {}), [turnId]: newPage };
                        // history entry only writes for brand-new chats; don't block the ack
                        stores.ensureHistoryEntry(ctx, chatId, chat.title || 'New Chat').catch(() => { });
                        // ack from cache, debounce the Drive write (no Drive wait before ack)
                        await stores.appendTurnCached(ctx, chatId, {
                                userMessage,
                                assistantMessage,
                                thinkMessage: null,
                                loopMessages: [],
                                title: chat.title || 'New Chat',
                                titleOverride: null,
                                activePages,
                        });
                        result = { userMessage, assistantMessage, turnId, page: newPage, parent, kind: userMessage.kind, activePages };
                });
                res.json(result);
        } catch (error) {
                console.error('editResponse error:', error);
                res.status(500).json({ error: error.message || 'Failed to save edit' });
        }
});

module.exports = router;
