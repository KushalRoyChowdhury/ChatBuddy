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

    // always appDataFolder — hidden app data, no visible Drive permission needed
    DRIVE_MODE: 'appdata',
    DRIVE_FOLDER: 'chatbuddyData', // unused in appdata mode

    SCOPES: [
        'https://www.googleapis.com/auth/drive.appdata',
        'https://www.googleapis.com/auth/userinfo.profile',
        'https://www.googleapis.com/auth/userinfo.email',
    ],

    LIMITS: {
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
