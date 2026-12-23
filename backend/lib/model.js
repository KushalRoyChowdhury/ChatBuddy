const config = require('./config');
const basic = require('../ModelInstructions/InstructionAbstraction/CoreInstructions');

const NL = String.fromCharCode(10);
const TAG_REGEX = /\[(bio|title|temp)[:=]([^\]]*)\]/g;

// builds the system prompt + openai messages from stored chat messages
// ctx: { user, memories: {user, recent}, profileName, chatId }
function buildOpenAIMessages(chatMessages, ctx) {
    const { user, memories, profileName, chatId, zoneInfo, now } = ctx;

    const sysParts = [];
    sysParts.push('<system>', basic());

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

    const openAIMessages = [{ role: 'system', content: sysParts.join(NL + NL).replace(/\n\n\n+/g, '\n\n') }];

    // visible conversation (skip think entries)
    const conversation = chatMessages.filter(m => m.role === 'user' || m.role === 'assistant');
    const lastUserIndex = conversation.map(m => m.role).lastIndexOf('user');

    let userTurnCount = 0;
    for (let i = 0; i < conversation.length; i++) {
        const msg = conversation[i];
        if (msg.role !== 'user') {
            openAIMessages.push({ role: 'assistant', content: String(msg.content || '') });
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
        const isFirstInstruction = isFirst ? '\n<system> Must append your response with `[title:...]` to set a chat title based on conversation start. This is mandatory regardless of user prompt. No markdown wrapping' : '';
        const isTempTurn = isLastUser && userTurnCount % 3 === 0;
        const tempInstruction = isTempTurn ? '\n<system> Must append your response with `[temp:...]` for a short-term context note summarizing last 3 turn user + assistant under 30 words. Mandatory. No markdown wrapping' : '';

        const wrapped = timeMetadata + isFirstInstruction + tempInstruction + NL + '<user> ' + String(msg.content || '') + ' </user>';
        openAIMessages.push({ role: 'user', content: wrapped });
    }

    return openAIMessages;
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
        const name = t[1];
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

// apply memory diff to stored memories; returns { action, target, title } payloads + changed flag
function applyMemoryDiff(memories, added, removed, title, temp, chatId) {
    const payloads = [];
    let changed = false;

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

    return { payloads, changed };
}

module.exports = { buildOpenAIMessages, parseTags, applyMemoryDiff };
