const config = require('./config');

const SEARCH_ENDPOINT = 'https://api.search.tinyfish.ai';
const FETCH_ENDPOINT = 'https://api.fetch.tinyfish.ai';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function clip(text, max) {
    const s = String(text || '');
    if (s.length <= max) return s;
    return s.slice(0, max).trimEnd() + '… (truncated)';
}

function escapeAttr(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// One HTTP call with timeout; returns { ok, data } or { ok:false, error, retryable }
async function requestJson(url, options) {
    const timeoutMs = config.SEARCH.REQUEST_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        if (res.status === 429) return { ok: false, status: 429, retryable: true, error: 'rate limited (429)' };
        if (!res.ok) {
            let detail = '';
            try { detail = (await res.text() || '').slice(0, 200); } catch (e) { /* ignore */ }
            return { ok: false, status: res.status, error: 'HTTP ' + res.status + (detail ? ' ' + detail : '') };
        }
        const data = await res.json();
        return { ok: true, data };
    } catch (e) {
        const msg = e.name === 'AbortError' ? 'request timed out' : (e.message || 'request failed');
        return { ok: false, error: msg };
    } finally {
        clearTimeout(timer);
    }
}

// [search: query] -> TinySearch, formatted for the model
async function searchWeb(query, key) {
    const q = String(query || '').trim();
    if (!q) return '<search_results query="">\nERROR: empty search query\n</search_results>';
    if (!String(key || '').trim()) return '<search_results query="' + escapeAttr(q) + '">\nERROR: TinyFish API key is not configured.\n</search_results>';

    const params = new URLSearchParams({ query: q });
    let out = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        out = await requestJson(SEARCH_ENDPOINT + '?' + params.toString(), {
            method: 'GET',
            headers: { 'X-API-Key': key, 'Accept': 'application/json' },
        });
        if (out.ok) break;
        // retry once on rate limit, then give up (error text goes back to the model)
        if (out.retryable && attempt === 0) { await sleep(1500); continue; }
        break;
    }

    if (!out || !out.ok) {
        return '<search_results query="' + escapeAttr(q) + '">\nERROR: search failed (' + escapeAttr(out && out.error || 'unknown error') + ')\n</search_results>';
    }

    const results = Array.isArray(out.data && out.data.results) ? out.data.results : [];
    if (results.length === 0) return '<search_results query="' + escapeAttr(q) + '">\nNo results found.\n</search_results>';

    const S = config.SEARCH;
    const lines = [];
    let idx = 0;
    for (const r of results.slice(0, S.MAX_RESULTS)) {
        idx++;
        const title = String(r.title || '').trim() || '(untitled)';
        const url = String(r.url || r.final_url || '').trim();
        const snippet = clip(String(r.snippet || '').trim(), S.MAX_SNIPPET_CHARS);
        const date = r.date ? ' (' + r.date + ')' : '';
        lines.push(idx + '. ' + title + date + (url ? ' — ' + url : ''));
        if (snippet) lines.push(snippet);
    }
    let body = lines.join('\n');
    if (body.length > S.MAX_RESULT_CHARS) body = clip(body, S.MAX_RESULT_CHARS);
    return '<search_results query="' + escapeAttr(q) + '">\n' + body + '\n</search_results>';
}

// [scrape: url] -> TinyFetch, formatted for the model
async function scrapePages(urls, key) {
    const list = (Array.isArray(urls) ? urls : []).filter(Boolean).slice(0, config.SEARCH.MAX_SCRAPE_URLS);
    if (list.length === 0) return '<scrape_results>\nERROR: no URLs given\n</scrape_results>';
    if (!String(key || '').trim()) return '<scrape_results>\nERROR: TinyFish API key is not configured.\n</scrape_results>';

    let out = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        out = await requestJson(FETCH_ENDPOINT, {
            method: 'POST',
            headers: { 'X-API-Key': key, 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ urls: list }),
        });
        if (out.ok) break;
        if (out.retryable && attempt === 0) { await sleep(1500); continue; }
        break;
    }

    if (!out || !out.ok) {
        return '<scrape_results>\nERROR: fetch failed (' + escapeAttr(out && out.error || 'unknown error') + ')\n</scrape_results>';
    }

    const S = config.SEARCH;
    const pages = Array.isArray(out.data && out.data.results) ? out.data.results : [];
    const errors = Array.isArray(out.data && out.data.errors) ? out.data.errors : [];
    const blocks = [];
    for (const p of pages) {
        const url = p.url || p.final_url || '';
        const title = String(p.title || '').trim();
        const text = clip(String(p.text || '').trim(), S.MAX_SCRAPE_PAGE_CHARS);
        blocks.push('<page url="' + escapeAttr(url) + '">' + (title ? '\ntitle: ' + title : '') + '\n' + text + '\n</page>');
    }
    for (const e of errors) {
        const url = typeof e === 'string' ? e : (e.url || e.target || '');
        const msg = typeof e === 'string' ? e : (e.error || e.message || JSON.stringify(e));
        blocks.push('<page url="' + escapeAttr(url) + '">\nERROR: ' + String(msg).slice(0, 300) + '\n</page>');
    }
    let body = blocks.join('\n');
    if (body.length > S.MAX_SCRAPE_CHARS) body = clip(body, S.MAX_SCRAPE_CHARS);
    return '<scrape_results>\n' + body + '\n</scrape_results>';
}

// dispatch one parsed tool tag -> result block text
async function runTool(name, args, raw, key) {
    const tool = String(name || '').toLowerCase();
    const list = Array.isArray(args) && args.length > 0 ? args : (raw ? [String(raw)] : []);
    if (tool === 'search') return searchWeb(list[0] || '', key);
    if (tool === 'scrape') return scrapePages(list, key);
    return '<tool_error>Unknown tool: ' + escapeAttr(tool) + '</tool_error>';
}

module.exports = { searchWeb, scrapePages, runTool };
