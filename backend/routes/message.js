const crypto = require('crypto');
const express = require('express');
const config = require('../lib/config');
const drive = require('../lib/drive');
const stores = require('../lib/stores');
const cache = require('../lib/cache');
const model = require('../lib/model');
const search = require('../lib/search');
const { requireAuth, fetchProfile } = require('../lib/auth');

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
    const { message, promptId, files, model: modelChoice, modelIndex, zoneInfo } = req.body || {};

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
            const memories = await stores.loadMemories(ctx);

            let profileName = '';
            try {
                if (!ctx.profile.data) {
                    ctx.profile = { data: await fetchProfile(ctx.auth), at: Date.now() };
                }
                profileName = ctx.profile.data.name || '';
            } catch (e) { /* profile optional */ }

            // edit/regenerate: repeat promptId -> nuke from that point
            const repeatIdx = chat.messages.findIndex(m => m.role === 'user' && m.id === promptId);
            let baseMessages;
            if (repeatIdx !== -1) {
                baseMessages = chat.messages.slice(0, repeatIdx);
            } else {
                baseMessages = [...chat.messages];
            }

            const userMessage = {
                id: promptId,
                role: 'user',
                content: String(message),
                model: modelChoice || '',
                hasFile: Array.isArray(files) && files.length > 0 ? files : null,
            };

            const conversation = [...baseMessages, userMessage];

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

            for (;;) {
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
                    loopMessages.push({ id: crypto.randomUUID(), role: 'think', content: res.roundThought, model: modelChoice || selectedModel, forMessage: null });
                }

                const tagText = scan.calls.map(c => '[' + c.name + ': ' + c.raw + ']').join(' ');
                const toolAssistant = {
                    id: crypto.randomUUID(),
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

                loopMessages.push({ id: crypto.randomUUID(), role: 'system', content: block, model: modelChoice || selectedModel });
                openAIMessages.push({ role: 'user', content: '<user> ' + block + ' </user>' });
            }

            // memory diff applied against a FRESH read so parallel devices don't clobber each other
            let payloads = [];
            let changed = false;
            await stores.updateMemories(ctx, (fresh) => {
                    const result = model.applyMemoryDiff(fresh, parsed.added, parsed.removed, parsed.title, parsed.temp, chatId);
                    payloads = result.payloads;
                    changed = result.changed;
                    return { changed: result.changed };
            });

            // build assistant message
            const assistantId = crypto.randomUUID();

            // every think row of this turn points at the final answer (frontend groups by it)
            if (lastRoundThought) {
                    loopMessages.push({ id: crypto.randomUUID(), role: 'think', content: lastRoundThought, model: modelChoice || selectedModel, forMessage: assistantId });
            }
            for (const m of loopMessages) {
                    if (m.role === 'think' && !m.forMessage) m.forMessage = assistantId;
            }
            const permChanged = payloads.some(p => ['remember', 'forget', 'update'].includes(p.action));
            const tempChanged = payloads.some(p => p.action === 'temp');
            const memoryStatus = permChanged && tempChanged ? 'both' : permChanged ? 'permanent' : tempChanged ? 'temporary' : null;

            const assistantMessage = {
                id: assistantId,
                role: 'assistant',
                content: JSON.stringify({
                    action: payloads[0]?.action || 'none',
                    target: payloads[0]?.target || [],
                    title: parsed.title || '',
                    response: fullResponse,
                }),
                model: modelChoice || selectedModel,
                memoryStatus,
            };

            // loop rows already carry the think blocks for this turn
            const thinkMessage = loopMessages.length === 0 && fullThought
                ? { id: crypto.randomUUID(), role: 'think', content: fullThought, model: modelChoice || selectedModel, forMessage: assistantId }
                : null;

            const nextTitle = parsed.title ? String(parsed.title).slice(0, 120) : (chat.title || 'New Chat');

            // PERSIST BEFORE DONE (delta write: fresh read + append/truncate by promptId)
            await stores.ensureHistoryEntry(ctx, chatId, nextTitle);
            await stores.appendTurn(ctx, chatId, {
                promptId,
                userMessage,
                thinkMessage,
                assistantMessage,
                loopMessages,
                title: nextTitle,
                titleOverride: parsed.title ? String(parsed.title).slice(0, 120) : null,
            });

            // send helper payloads then done
            for (const payload of payloads) {
                write({ type: 'helper', content: JSON.stringify(payload) });
            }
            write({ type: 'done', content: { assistantId, title: nextTitle, content: assistantMessage.content, model: assistantMessage.model, memoryStatus } });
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

module.exports = router;
