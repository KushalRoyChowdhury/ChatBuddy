const IS_PROD = process.env.NODE_ENV === 'production';

const MIN = 60 * 1000;

module.exports = {
    IS_PROD,
    PORT: process.env.PORT || 8000,
    CLIENT_ID: process.env.CLIENT_ID,
    CLIENT_SECRET: process.env.CLIENT_SECRET,
    CALLBACK_URL: process.env.CALLBACK_URL,
    FRONTEND_URL: process.env.FRONTEND_URL,
    SERVER_API_KEYS: [process.env.GEMINI_API_KEY_0, process.env.GEMINI_API_KEY_1],

    // web tools: [search: query] / [scrape: url] loop (up to MAX_ROUNDS tool rounds per turn)
    SEARCH: {
        MAX_ROUNDS: 9,
        MAX_RESULTS: 10,
        MAX_SNIPPET_CHARS: 9999,
        MAX_RESULT_CHARS: 9999,
        MAX_SCRAPE_URLS: 10,
        MAX_SCRAPE_PAGE_CHARS: 9999,
        MAX_SCRAPE_CHARS: 99999,
        REQUEST_TIMEOUT_MS: 20000,
        EXHAUSTED_NOTE: '<system> Search turns exhausted. Do not call [search] or [scrape] again. Answer the user now using the results above. </system>',
        // injected into the system prompt only when web search is enabled (toggle + key)
        PROMPT: `-- Web Tools --\nYou can access the live web with two tools:\n  [search: query]  -> search the web; returns numbered titles, URLs and snippets\n  [scrape: url]    -> fetch a page as clean markdown (comma-separate multiple URLs)\nRules:\n- Use them only when up-to-date or external info is genuinely needed.\n- Call a tool by writing ONLY the tag as your reply (no prose next to it); you may emit several tags on the same line.\n- Tool results arrive in <search_results> / <scrape_results> blocks. Never invent results; cite source URLs inline when you use them.\n- When done, answer normally without any tool tag.`
    },

    // always appDataFolder — hidden app data, no visible Drive permission needed
    DRIVE_MODE: 'appdata',
    DRIVE_FOLDER: 'chatbuddyData', // unused in appdata mode

    SCOPES: [
        'https://www.googleapis.com/auth/drive.appdata',
        'https://www.googleapis.com/auth/userinfo.profile',
        'https://www.googleapis.com/auth/userinfo.email',
    ],

    // GitHub repos used as the "paywall" unlock: two slots (owner/name), filled by the user.
    GITHUB_REPOS: [
        'https://github.com/KushalRoyChowdhury/ChatBuddy',
        'https://github.com/KushalRoyChowdhury/fluxflow-cli',
    ],

    LIMITS: {
        BRANCH: {
            EDIT_FREE: 4,
            EDIT_UNLOCKED: 9,
            REGEN_FREE: 4,
            REGEN_UNLOCKED: 29,
        },
        FILE_BYTES: 5 * 1024 * 1024,
        FILES_PER_CHAT: 25,
        CACHE_BYTES: 128 * 1024 * 1024,
        MEMORY_CHARS: 2000 * 4,
        TEMP_MEMORY_CHARS: 1500 * 4,
        CONTEXT_CHARS: 30000 * 4,
    },

    TTL: {
        CTX_IDLE: 30 * MIN,
        CHAT: 30 * MIN,
        FILES: 15 * MIN,
        HISTORY: 6 * 60 * MIN,
    },
};
