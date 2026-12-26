const config = require('./config');
const basic = require('../ModelInstructions/InstructionAbstraction/CoreInstructions');
const webInstruction = require('../ModelInstructions/ChatBuddy_CoreInstructions/webInstructions');

const NL = String.fromCharCode(10);
// tags/tools accept any opener/closer mix: [..], <..], [..>, <..>
const TAG_REGEX = /[\[<](bio|title|temp)[:=]([^\]>]*)[\]>]/gi;
const TOOL_REGEX = /[\[<](search|scrape)[:=]([^\]>]*)[\]>]/gi;

// builds the system prompt + openai messages from stored chat messages
// ctx: { user, memories: {user, recent}, profileName, chatId }
function buildOpenAIMessages(chatMessages, ctx) {
    const { user, memories, profileName, chatId, zoneInfo, now } = ctx;
    // web tool availability: strict boolean (toggle ON + usable key), prompt side consumes it
    const webAvailable = ctx.webSearch === true;

    const devMode = ctx.developerMode === true;
    let systemContent;

    if (devMode) {
        // developer mode: the user's custom instruction is the whole system prompt;
        // web tool syntax is only injected when web tools are available
        const devParts = [];
        devParts.push('<system>');
        const customInstruction = (user.cInstruction || '').trim();
        if (customInstruction) { devParts.push(customInstruction); devParts.push(''); }
        if (webAvailable) devParts.push(webInstruction);
        // recent memories (other chats only, low priority)
        const recentOtherDev = memories.recent.filter(m => (m.chatId || m.id) !== chatId);
        if (recentOtherDev.length > 0) {
                devParts.push('', '-- Recent Chats (Low Priority) --', '- ' + recentOtherDev.map(m => m.content).join(NL + '- '));
        }
        devParts.push('</system>')
        systemContent = devParts.join(NL);
    } else {
        const sysParts = [];
        sysParts.push('<system>', basic(webAvailable));

        // user info block
        const nickname = (user.nickname || '').trim();
        const instruction = (user.cInstruction || '').trim();
        const firstName = (profileName || '').split(' ')[0] || '';
        let userInfo = '';
        if (nickname === '<><NONE><>') {
            userInfo = instruction ? `-- User Info --${NL}* Instruction: ${instruction}` : '';
        } else if (nickname && instruction) {
            userInfo = `-- User Info --${NL}* Name: ${firstName}${NL}* Nickname: ${nickname}${NL}* Instruction: ${instruction}`;
        } else if (nickname) {
            userInfo = `-- User Info --${NL}* Name: ${firstName}${NL}* Nickname: ${nickname}`;
        } else if (instruction) {
            userInfo = `-- User Info --${NL}* Name: ${firstName}${NL}* Instruction: ${instruction}`;
        } else if (firstName) {
            userInfo = `-- User Name: ${firstName} --`;
        }
        if (userInfo) sysParts.push(userInfo);

        // long-term memories
        if (memories.user.length > 0) {
            sysParts.push('', '-- Memories --', '- ' + memories.user.map(m => m.content).join(NL + '- '));
        }

        // recent memories (other chats only, low priority)
        const recentOther = memories.recent.filter(m => (m.chatId || m.id) !== chatId);
        if (recentOther.length > 0) {
            sysParts.push('', '-- Recent Chats (Low Priority) --', '- ' + recentOther.map(m => m.content).join(NL + '- '));
        }

        sysParts.push('</system>');
        systemContent = sysParts.join(NL).replace(/\n\n\n+/g, '\n\n');
    }

    const openAIMessages = systemContent ? [{ role: 'system', content: systemContent }] : [];

    // visible conversation (skip think entries)
    const conversation = chatMessages.filter(m => m.role === 'user' || m.role === 'assistant' || m.role === 'system');
    const lastUserIndex = conversation.map(m => m.role).lastIndexOf('user');
    const sourceRefs = [null];

    let userTurnCount = 0;
    for (let i = 0; i < conversation.length; i++) {
        const msg = conversation[i];
        // tool result row: handed to the model as a plain user turn, no metadata
        if (msg.role === 'system') {
            openAIMessages.push({ role: 'user', content: '<user> ' + String(msg.content || '') + ' </user>' });
            sourceRefs.push(null);
            continue;
        }
        if (msg.role !== 'user') {
            // stored assistant rows are the UI rendering wrapper {action, target, title, response};
            // the model must only ever see the plain reply text
            let assistantText = String(msg.content || '');
            try {
                const wrap = JSON.parse(assistantText);
                if (wrap && typeof wrap.response === 'string' && !Array.isArray(wrap)) assistantText = wrap.response;
            } catch (e) { /* plain text row (tool call) — keep as-is */ }
            // never ship an empty assistant message — upstream proxies "sanitise" it with a
            // '[System: Empty message content sanitised to satisfy protocol]' line the model then reads
            if (!assistantText.trim()) assistantText = '(empty response)';
            openAIMessages.push({ role: 'assistant', content: assistantText });
            sourceRefs.push(msg);
            continue;
        }
        if (String(msg.content || '').trim() === '<system> history context truncated </system>') {
                // history truncation marker: pass through raw, no <user> wrapper or metadata
                openAIMessages.push({ role: 'user', content: String(msg.content || '').trim() });
                sourceRefs.push(msg);
                continue;
        }
        userTurnCount++;
        const isLastUser = i === lastUserIndex;
        let timeMetadata = '';
        if (isLastUser) {
            const date = now || new Date();
            let stamp;
            try {
                stamp = date.toLocaleString('en-CA', {
                    timeZone: zoneInfo || 'UTC',
                    year: 'numeric', month: '2-digit', day: '2-digit',
                    hour: 'numeric', minute: '2-digit', hour12: true,
                });
            } catch (e) {
                stamp = date.toISOString();
            }
            timeMetadata = `<metadata> Time: ${stamp} </metadata>`;
        }

        const isFirst = conversation.length === 1 && isLastUser;
        const isFirstInstruction = isFirst ? '\n<system> Must append your response with `[title:...]` to set a chat title based on conversation start. This is mandatory regardless of user prompt. No markdown wrapping </system>' : '';
        const isTempTurn = isLastUser && userTurnCount % 3 === 0;
        const tempInstruction = isTempTurn ? '\n<system> Must append your response with `[temp:...]` for a short-term context note summarizing last 3 turn user + assistant under 30 words. Mandatory. No markdown wrapping </system>' : '';

        const wrapped = timeMetadata + isFirstInstruction + tempInstruction + NL + '<user> ' + String(msg.content || '') + ' </user>';
        openAIMessages.push({ role: 'user', content: wrapped });
        sourceRefs.push(msg);
        }

        return { messages: openAIMessages, sourceRefs };
        }

// parse trailing tags out of the model tail buffer
// returns { visible, helperOutput: [{action, target, title}], tags, removed: [...] }
function parseTags(tail) {
    TAG_REGEX.lastIndex = 0;
    const tags = [];
    let match;
    let firstTagStart = -1;
    while ((match = TAG_REGEX.exec(tail)) !== null) {
        if (firstTagStart === -1) firstTagStart = match.index;
        tags.push(match);
    }
    const visible = firstTagStart === -1 ? tail : tail.slice(0, firstTagStart);

    const added = [];
    const removed = [];
    let title = '';
    let temp = '';

    for (const t of tags) {
        const name = String(t[1] || '').toLowerCase();
        const body = t[2].trim();
        if (name === 'temp') {
            let v = body;
            try {
                const p = JSON.parse(body);
                if (p && typeof p.temp === 'string') v = p.temp;
                else if (p && Array.isArray(p.target) && typeof p.target[0] === 'string') v = p.target[0];
            } catch (e) { /* plain text */ }
            temp = v;
        } else if (name === 'title') {
            let v = body;
            try {
                const p = JSON.parse(body);
                if (p && typeof p.title === 'string') v = p.title;
            } catch (e) { /* plain text */ }
            title = v;
        } else if (name === 'bio') {
            const marker = body[0];
            const str = body.slice(1).trim();
            if (marker === '+' && str) added.push(str);
            else if (marker === '-' && str) removed.push(str);
        }
    }

    return { visible, tags, added, removed, title, temp };
}

// names the hold-back waits for (case-insensitive). Anything else is free text.
const HOLD_NAMES = ['bio', 'title', 'temp', 'search', 'scrape'];

// could `inner` (text after an opener, no closer seen yet) still become a recognized tag?
// e.g. '<bi' / '<bio:' → yes; '<th' / '<thinking' / '<3 cats' / '< b' → no (bail early).
function couldBeRecognizedTag(inner) {
    const s = String(inner || '');
    if (!s.length) return true; // bare opener, undecided yet
    const sep = s.search(/[:=]/);
    const name = (sep === -1 ? s : s.slice(0, sep)).toLowerCase();
    if (!/^[a-z]+$/.test(name)) return false; // non-letters: '<3', '< b', '<div'
    return HOLD_NAMES.some(n => n.startsWith(name));
}

// streaming hold-back: index of the earliest '['/'<' that might begin a recognized tag.
// Used to park a trailing piece of streamed text until the tag is decidable.
function findHoldIndex(buf) {
    const text = String(buf || '');
    let pos = 0;
    while (pos < text.length) {
        // earliest opener candidate: '[' or '<' (models mix up the two pairs)
        const iBracket = text.indexOf('[', pos);
        const iAngle = text.indexOf('<', pos);
        const i = iBracket === -1 ? iAngle : (iAngle === -1 ? iBracket : Math.min(iBracket, iAngle));
        if (i === -1) return text.length;
        const rest = text.slice(i);
        // a complete candidate ends at the first ']' or '>'
        const cBracket = rest.indexOf(']');
        const cAngle = rest.indexOf('>');
        const close = cBracket === -1 ? cAngle : (cAngle === -1 ? cBracket : Math.min(cBracket, cAngle));
        if (close === -1) {
            // unclosed: hold only while it could still be one of our names,
            // otherwise (e.g. '<thinking') release it and keep scanning
            if (couldBeRecognizedTag(rest.slice(1))) return i;
            pos = i + 1;
            continue;
        }
        const head = rest.slice(0, close + 1);
        if (/^[\[<](bio|title|temp|search|scrape)[:=]/i.test(head)) return i;
        // not a tag (e.g. a markdown link or <angle> prose) — keep scanning after the opener
        pos = i + 1;
    }
    return text.length;
}

// find tool tags ([search: q] / [scrape: url1, url2]) in a model tail
// returns { calls: [{name, args, raw}], firstIndex, visible }
function parseToolCalls(tail) {
    const text = String(tail || '');
    TOOL_REGEX.lastIndex = 0;
    const calls = [];
    let firstIndex = -1;
    let match;
    while ((match = TOOL_REGEX.exec(text)) !== null) {
        if (firstIndex === -1) firstIndex = match.index;
        const name = match[1].toLowerCase();
        const raw = match[2].trim();
        let args = [];
        if (name === 'search') {
            if (raw) args = [raw];
        } else if (name === 'scrape') {
            args = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
        }
        calls.push({ name, args, raw });
    }
    const visible = firstIndex === -1 ? text : text.slice(0, firstIndex);
    return { calls, firstIndex, visible };
}

// strip backend-only rows before serving a chat to the UI:
//  - every `system` row (tool results)
//  - every `assistant` row immediately followed by a `system` row (the tool call)
function filterVisibleMessages(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m) continue;
        if (m.role === 'system') continue;
        if (m.role === 'assistant' && list[i + 1] && list[i + 1].role === 'system') continue;
        if (Array.isArray(m.memoryOps)) {
                // backend-only memory bookkeeping — never sent to the UI
                const { memoryOps, ...rest } = m;
                out.push(rest);
                continue;
        }
        out.push(m);
    }
    return out;
}

// undo a turn's previously applied memory op (one memory op per turn)
function revertMemoryOps(memories, ops, chatId) {
    let changed = false;
    for (const op of Array.isArray(ops) ? ops : []) {
        if (!op) continue;
        const targets = Array.isArray(op.target) ? op.target : [];
        if (op.action === 'remember') {
            for (const s of targets) {
                if (s && memories.user.some(m => m.content === s)) {
                    memories.user = memories.user.filter(m => m.content !== s);
                    changed = true;
                }
            }
        } else if (op.action === 'forget') {
            for (const s of targets) {
                if (s && !memories.user.some(m => m.content === s)) {
                    memories.user = [...memories.user, { content: s, saveDate: require('./stores').dateString() }];
                    changed = true;
                }
            }
        } else if (op.action === 'update') {
            const oldStr = targets[0];
            const newStr = targets[1];
            if (oldStr && newStr && memories.user.some(m => m.content === newStr)) {
                memories.user = memories.user.map(m => m.content === newStr ? { ...m, content: oldStr, saveDate: require('./stores').dateString() } : m);
                changed = true;
            }
        } else if (op.action === 'temp') {
            if (chatId) {
                const before = memories.recent.length;
                memories.recent = memories.recent.filter(m => m.chatId !== chatId && m.id !== chatId);
                if (memories.recent.length !== before) changed = true;
            }
        }
    }
    return changed;
}

// apply memory diff to stored memories; returns payloads + changed + hasNewOp
// prevOps: the last memory op applied for this turn (same turnId) — reverted first
function applyMemoryDiff(memories, added, removed, title, temp, chatId, prevOps) {
    const payloads = [];
    const hasNewOp = added.length > 0 || removed.length > 0 || !!temp;
    let changed = false;

    // one memory op per turn: regen/edit of the same prompt replaces its last op
    if (hasNewOp && Array.isArray(prevOps) && prevOps.length > 0) {
        changed = revertMemoryOps(memories, prevOps, chatId);
    }

    if (added.length > 0 && removed.length > 0) {
        const pairs = Math.max(added.length, removed.length);
        for (let i = 0; i < pairs; i++) {
            const oldStr = removed[i] !== undefined ? removed[i] : removed[removed.length - 1];
            const newStr = added[i] !== undefined ? added[i] : added[added.length - 1];
            if (oldStr && memories.user.some(m => m.content === oldStr) && oldStr !== newStr) {
                memories.user = memories.user.map(m => m.content === oldStr ? { content: newStr, saveDate: require('./stores').dateString() } : m);
                changed = true;
            } else if (newStr && !memories.user.some(m => m.content === newStr)) {
                memories.user = [...memories.user, { content: newStr, saveDate: require('./stores').dateString() }];
                changed = true;
            }
            payloads.push({ action: 'update', target: [oldStr, newStr], title: title || '' });
        }
    } else {
        for (const str of added) {
            if (!memories.user.some(m => m.content === str)) {
                memories.user = [...memories.user, { content: str, saveDate: require('./stores').dateString() }];
                changed = true;
            }
            payloads.push({ action: 'remember', target: [str], title: title || '' });
        }
        for (const str of removed) {
            if (memories.user.some(m => m.content === str)) {
                memories.user = memories.user.filter(m => m.content !== str);
                changed = true;
            }
            payloads.push({ action: 'forget', target: [str], title: title || '' });
        }
    }

    if (title && payloads.length === 0 && !temp) {
        payloads.push({ action: 'none', target: [], title });
    }

    if (temp) {
        memories.recent = require('./stores').setRecentMemory(memories.recent, chatId, temp);
        changed = true;
        payloads.push({ action: 'temp', target: [temp], title: title || '' });
    }

    memories.user = require('./stores').trimMemories(memories.user, config.LIMITS.MEMORY_CHARS);
    memories.recent = require('./stores').trimMemories(memories.recent, config.LIMITS.TEMP_MEMORY_CHARS);

    if (payloads.length === 0) payloads.push({ action: 'none', target: [], title: '' });

    return { payloads, changed, hasNewOp };
    }

    module.exports = { buildOpenAIMessages, parseTags, parseToolCalls, filterVisibleMessages, applyMemoryDiff, revertMemoryOps, findHoldIndex };
