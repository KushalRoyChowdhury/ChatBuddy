// Frontend mirror of backend/lib/chatTree.js (no Node deps).
const rid = () => 'id-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);

export const pageKey = (turnId, page) => turnId + '::page-' + page;
export const userIdFor = (turnId, page) => turnId + '::page-' + page + '::u';
export const assistantIdFor = (turnId, page) => turnId + '::page-' + page + '::a';

export function parsePageKey(key) {
    if (!key || typeof key !== 'string') return null;
    const i = key.lastIndexOf('::page-');
    if (i === -1) return null;
    const turnId = key.slice(0, i);
    const page = Number(key.slice(i + 7));
    if (!turnId || !Number.isInteger(page) || page < 1) return null;
    return { turnId, page };
}

// Normalize a chat payload; legacy payloads are migrated in memory the same way
// the backend migrates them on read. Idempotent.
export function normalizeChat(chat) {
    const out = (chat && typeof chat === 'object') ? { ...chat } : { chatID: '', title: 'New Chat', messages: [] };
    const rows = Array.isArray(out.messages) ? out.messages : [];
    if (!out.activePages || typeof out.activePages !== 'object' || Array.isArray(out.activePages)) out.activePages = {};
    const legacy = rows.some(r => r && (r.turnId === undefined || r.page === undefined));
    if (!legacy) { out.messages = rows; return out; }

    const groups = [];
    for (const row of rows) {
        if (!row) continue;
        if (row.role === 'user') groups.push({ user: row, rest: [] });
        else if (groups.length) groups[groups.length - 1].rest.push(row);
    }

    const next = [];
    let parent = null;
    for (const g of groups) {
        const turnId = g.user.id || rid();
        const page = 1;
        if (out.activePages[turnId] === undefined) out.activePages[turnId] = 1;
        next.push({ ...g.user, id: userIdFor(turnId, page), turnId, page, parent, kind: 'new' });
        let lastAssistant = -1;
        for (let i = g.rest.length - 1; i >= 0; i--) {
            if (g.rest[i].role === 'assistant') { lastAssistant = i; break; }
        }
        const finalAid = assistantIdFor(turnId, page);
        g.rest.forEach((row, idx) => {
            if (row.role === 'think') {
                next.push({ ...row, id: row.id || rid(), turnId, page, forMessage: finalAid });
            } else if (row.role === 'assistant') {
                next.push({ ...row, id: idx === lastAssistant ? finalAid : (row.id || rid()), turnId, page });
            } else {
                next.push({ ...row, turnId, page });
            }
        });
        parent = pageKey(turnId, page);
    }
    out.messages = next;
    return out;
}

export function buildTree(rows) {
    const pages = new Map();
    const turnPages = new Map();
    const children = new Map();
    const roots = [];
    for (const row of rows || []) {
        if (!row || !row.turnId || !row.page) continue;
        const key = pageKey(row.turnId, row.page);
        let pg = pages.get(key);
        if (!pg) {
            pg = { key, turnId: row.turnId, page: row.page, rows: [] };
            pages.set(key, pg);
            if (!turnPages.has(row.turnId)) turnPages.set(row.turnId, []);
            turnPages.get(row.turnId).push(pg);
        }
        pg.rows.push(row);
        if (row.role === 'user') {
            const par = row.parent || null;
            if (par) {
                if (!children.has(par)) children.set(par, []);
                if (!children.get(par).includes(row.turnId)) children.get(par).push(row.turnId);
            } else if (!roots.includes(row.turnId)) {
                roots.push(row.turnId);
            }
        }
    }
    for (const list of turnPages.values()) list.sort((a, b) => a.page - b.page);
    return { pages, turnPages, children, roots };
}

// Active path = active page per turn, following child turns from the root.
export function activePath(rows, activePages) {
    const tree = buildTree(rows);
    const ap = (activePages && typeof activePages === 'object') ? activePages : {};
    const path = [];
    let turnId = tree.roots.length ? tree.roots[tree.roots.length - 1] : null;
    let guard = 0;
    while (turnId && guard++ < 20000) {
        const pages = tree.turnPages.get(turnId) || [];
        if (!pages.length) break;
        const want = Number(ap[turnId]) || 1;
        const active = pages.find(p => p.page === want) || pages[0];
        for (const r of active.rows) path.push(r);
        const kids = tree.children.get(active.key) || [];
        turnId = kids.length ? kids[kids.length - 1] : null;
    }
    return { path, tree };
}

// Ordered rows from the root down to (and including) the given page key.
export function chainFromPage(rows, key) {
    const tree = buildTree(rows);
    const out = [];
    let k = key;
    let guard = 0;
    while (k && guard++ < 10000) {
        const pg = tree.pages.get(k);
        if (!pg) break;
        out.unshift(...pg.rows);
        const u = pg.rows.find(r => r.role === 'user');
        k = u ? (u.parent || null) : null;
    }
    return out;
}

// Prompt group of a page (mirror of backend chatTree.pgroupOf).
export function pgroupOf(row) {
    if (!row) return null;
    if (row.pgroup !== undefined && row.pgroup !== null && row.pgroup !== '') return Number(row.pgroup);
    return row.kind === 'edit' ? (Number(row.page) || 1) : 1;
}

export function nextPage(rows, turnId) {
    let max = 0;
    for (const r of rows || []) {
        if (r && r.turnId === turnId) max = Math.max(max, r.page || 0);
    }
    return max + 1;
}

export function pageCounts(rows, turnId, pgroup) {
    const kinds = new Map();
    for (const r of rows || []) {
        if (!r || r.turnId !== turnId || r.role !== 'user') continue;
        if (pgroup !== undefined && pgroup !== null && pgroupOf(r) !== Number(pgroup)) continue;
        if (!kinds.has(r.page)) kinds.set(r.page, r.kind || 'new');
    }
    let edits = 0;
    let regens = 0;
    for (const k of kinds.values()) {
        if (k === 'edit' || k === 'assistant-edit') edits++;
        else if (k === 'regen') regens++;
    }
    return { pages: kinds.size, edits, regens };
}
