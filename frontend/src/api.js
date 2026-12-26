import pako from 'pako';

const BASE = process.env.REACT_APP_BACKEND_URL;
const GZIP_MIN_BYTES = 256;

// gzip JSON string bodies (>= 256B) so the browser sends compressed requests directly
function encodeBody(options) {
    if (typeof options.body !== 'string' || options.body.length < GZIP_MIN_BYTES) return options;
    const headers = { ...(options.headers || {}) };
    const ct = String(headers['Content-Type'] || headers['content-type'] || '');
    if (!/application\/json/i.test(ct)) return options;
    const gz = pako.gzip(options.body, { level: 9 });
    if (gz.length >= options.body.length) return options; // not worth it
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Type'] = 'application/json';
    return { ...options, headers, body: gz };
}

async function req(path, options = {}) {
    const opts = encodeBody(options);
    const res = await fetch(`${BASE}${path}`, {
        credentials: 'include',
        ...opts,
    });
    if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        try {
            const data = await res.json();
            if (data && data.error) msg = data.error;
        } catch (e) { /* ignore */ }
        throw new Error(msg);
    }
    return res;
}

export async function authStatus() {
    return (await req('/auth/status')).json();
}

export async function authUser() {
    return (await req('/auth/user')).json();
}

export async function logout() {
    return (await req('/auth/logout')).json();
}

export async function loadChats() {
    return (await req('/loadChats')).json();
}

export async function loadChat(chatId) {
    return (await req(`/loadChat?chatId=${encodeURIComponent(chatId)}`)).json();
}

export async function loadUser() {
    return (await req('/loadUser')).json();
}

export async function saveUser(user) {
    return (await req('/saveUser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user),
    })).json();
}

export async function loadMemory() {
    return (await req('/loadMemory')).json();
}

export async function deleteMem(memory) {
    return (await req('/deleteMem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memory }),
    })).json();
}

export async function renameChat(chatId, newTitle) {
    return (await req(`/rename?chatId=${encodeURIComponent(chatId)}&newTitle=${encodeURIComponent(newTitle)}`, {
        method: 'POST',
    })).json();
}

export async function deleteChat(chatId) {
    return (await req(`/deleteChat?chatId=${encodeURIComponent(chatId)}`, {
        method: 'POST',
    })).json();
}

export async function importChat(chatId, title, messages) {
    return (await req('/importChat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, title, messages }),
    })).json();
}

export async function uploadFiles(chatId, files) {
    const form = new FormData();
    files.forEach((f) => form.append('image', f));
    return (await req(`/upload?chatId=${encodeURIComponent(chatId)}`, {
        method: 'POST',
        body: form,
    })).json();
}

export async function fetchFile(chatId, uploadId) {
    return (await req(`/file?chatId=${encodeURIComponent(chatId)}&uploadId=${encodeURIComponent(uploadId)}`)).blob();
}

// SSE stream: reads response body and dispatches {type, content} events
export async function streamChat(chatId, payload, handlers, signal) {
    const res = await fetch(`${BASE}/message?chatId=${encodeURIComponent(chatId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
        signal,
    });
    if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        try { const d = await res.json(); if (d && d.error) msg = d.error; } catch (e) { /* ignore */ }
        throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop();
        for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith('data: ')) continue;
            const dataStr = line.slice(6).trim();
            if (dataStr === '[DONE]') continue;
            let event;
            try { event = JSON.parse(dataStr); } catch (e) { continue; }
            if (handlers[event.type]) handlers[event.type](event.content);
        }
    }
}

export async function setActivePage(chatId, activePages) {
    return (await req('/setActivePage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, activePages }),
    })).json();
}

export async function editAssistantResponse(chatId, payload) {
    return (await req(`/editResponse?chatId=${encodeURIComponent(chatId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    })).json();
}

export async function starUnlock() {
    return (await req('/starUnlock', { method: 'POST' })).json();
}

export async function loadChatManifest(chatId) {
    const res = await req('/loadChatFiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ load: chatId }),
    });
    const text = await res.text();
    let manifest = [];
    for (const raw of text.split('\n\n')) {
        const line = raw.trim();
        if (!line.startsWith('data: ')) continue;
        const dataStr = line.slice(6).trim();
        if (dataStr === '[DONE]') continue;
        try {
            const event = JSON.parse(dataStr);
            if (event.type === 'manifest') manifest = event.files || [];
        } catch (e) { /* ignore */ }
    }
    return manifest;
}
