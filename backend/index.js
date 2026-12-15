// Update 2.5.2
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fileUpload = require('express-fileupload');
// Google SDK removed — using OpenAI-compatible endpoints (global fetch)
const { google } = require('googleapis');
const cookieParser = require('cookie-parser');
const stream = require('stream');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs').promises;
const fsSync = require('fs');
const compression = require('compression');
const pako = require('pako');

const app = express();
const PORT = process.env.PORT || 8000;

const SERVER_API_KEY = [process.env.GEMINI_API_KEY_0, process.env.GEMINI_API_KEY_1];

// Middleware
app.use(express.static(path.join(__dirname, 'build')));
app.use(compression({
    level: 9,
    filter: (req, res) => {
        if (req.path === '/model') return false;
        return compression.filter(req, res);
    }
}));
app.use(cors({
    origin: [process.env.FRONTEND_URL, '::1'],
    credentials: true,
}));
app.use(express.json());
app.use(cookieParser());
app.set('trust proxy', 1);
app.use(fileUpload({
    useTempFiles: false,
    tempFileDir: '/tmp/',
    limits: { fileSize: 50 * 1024 * 1024 },
}));
app.use((req, res, next) => {
    if (req.headers['content-encoding'] === 'gzip' && req.headers['content-type'] === 'application/octet-stream') {
        const chunks = [];
        req.on('data', (chunk) => {
            chunks.push(chunk);
        });
        req.on('end', () => {
            req.body = Buffer.concat(chunks);
            next();
        });
    } else {
        next();
    }
});

// Google Drive API setup
const oauth2Client = new google.auth.OAuth2(
    process.env.CLIENT_ID,
    process.env.CLIENT_SECRET,
    process.env.CALLBACK_URL
);

const scopes = [
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email'
];

// per-user access expiry } keyed by user email
const tokenCache = {};

const setOAuthCredentials = async (req, res, next) => {
    const refreshToken = req.cookies.refresh_token;
    const email = req.cookies.user_email || '_anon';

    if (!refreshToken) {
        return res.status(401).send('Unauthorized. No refresh token. Please log out and log in again.');
    }

    try {
        const cached = tokenCache[email];
        // use cached token if still valid (60s safety margin)
        if (cached && cached.expiry > Date.now() + 60000) {
            oauth2Client.setCredentials({ access_token: cached.token, refresh_token: refreshToken });
            return next();
        }
        // no valid cached token — FORCE a refresh using the refresh token
        oauth2Client.setCredentials({ refresh_token: refreshToken });
        const { credentials } = await oauth2Client.refreshAccessToken();
        const token = credentials.access_token;
        const expiry = credentials.expiry_date || Date.now() + 3600000; // default 1h
        tokenCache[email] = { token, expiry };
        // keep the cookie in sync (1h maxAge matches real token lifetime)
        res.cookie('access_token', token, { httpOnly: true, maxAge: 3600000, sameSite: 'none', secure: true });
        oauth2Client.setCredentials({ access_token: token, refresh_token: refreshToken });
        next();

    } catch (error) {
        console.error('Error refreshing access token:', error.message);
        // refresh token itself is dead — full logout
        delete tokenCache[email];
        res.clearCookie('access_token');
        res.clearCookie('refresh_token');
        return res.status(401).json({ error: 'Authentication expired. Please log in again.' });
    }
};


app.get('/auth/google', async (req, res) => {
    try {
        const authUrlOptions = {
            access_type: 'offline',
            scope: scopes,
        };

        const refreshToken = req.cookies.refresh_token;

        if (refreshToken) {
            oauth2Client.setCredentials({ refresh_token: refreshToken });
            const oauth2 = google.oauth2({ auth: oauth2Client, version: 'v2' });
            const { data } = await oauth2.userinfo.get();
            if (data.email) {
                authUrlOptions.login_hint = data.email;
            }
        } else {
            authUrlOptions.prompt = 'consent';
        }

        const url = oauth2Client.generateAuthUrl(authUrlOptions);
        res.redirect(url);
    } catch (error) {
        console.error('Error generating auth URL:', error);
        res.clearCookie('access_token');
        res.clearCookie('refresh_token');
        const url = oauth2Client.generateAuthUrl({
            access_type: 'offline',
            scope: scopes,
            prompt: 'consent',
        });
        res.redirect(url);
    }
});

app.get('/auth/google/callback', async (req, res) => {
    const { code } = req.query;
    try {
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);

        const oauth2 = google.oauth2({ auth: oauth2Client, version: 'v2' });
        const { data } = await oauth2.userinfo.get();

        const isProduction = process.env.NODE_ENV === 'production';
        const cookieOptions = {
            httpOnly: true,
            sameSite: 'strict',
            secure: isProduction,
        };

        res.cookie('access_token', tokens.access_token, { ...cookieOptions, maxAge: 24 * 60 * 60 * 1000 }); // 1 day
        if (tokens.refresh_token) {
            res.cookie('refresh_token', tokens.refresh_token, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 }); // 30 days
        }
        res.cookie('user_email', data.email, { ...cookieOptions, httpOnly: false, maxAge: 30 * 24 * 60 * 60 * 1000 });

        res.redirect(process.env.FRONTEND_URL);
    } catch (error) {
        console.error('Error getting tokens:', error);
        res.redirect(process.env.FRONTEND_URL);
    }
});

app.get('/auth/status', (req, res) => {
    if (req.cookies.access_token && req.cookies.refresh_token && req.cookies.user_email) {
        res.json({ isAuthenticated: true });
    } else {
        res.json({ isAuthenticated: false });
    }
});

app.get('/auth/logout', (req, res) => {
    res.clearCookie('access_token');
    res.clearCookie('refresh_token');
    res.clearCookie('user_email');
    res.json({ success: true });
});

app.get('/auth/user', setOAuthCredentials, async (req, res) => {
    try {
        const oauth2 = google.oauth2({
            auth: oauth2Client,
            version: 'v2'
        });
        const { data } = await oauth2.userinfo.get();
        res.json(data);
    } catch (error) {
        console.error('Error fetching user data:', error);
        res.status(500).send('Failed to fetch user data');
    }
});

const drive = google.drive('v3');

app.get('/api/drive/read', setOAuthCredentials, async (req, res) => {
    try {
        const response = await drive.files.list({
            auth: oauth2Client,
            q: "name='chatbuddy_data.bin'",
            spaces: 'appDataFolder',
            fields: 'files(id, name, modifiedTime)',
        });

        if (response.data.files.length === 0) {
            return res.status(404).send('File not found');
        }

        const fileId = response.data.files[0].id;
        const modifiedTime = response.data.files[0].modifiedTime;

        const fileResponse = await drive.files.get(
            { auth: oauth2Client, fileId: fileId, alt: 'media' },
            { responseType: 'arraybuffer' }
        );

        const compressedData = Buffer.from(fileResponse.data);
        const decompressedData = pako.ungzip(compressedData, { to: 'string' });
        const jsonData = JSON.parse(decompressedData);

        res.json({ modifiedTime, data: jsonData });

    } catch (error) {
        console.error('Error reading from Google Drive:', error);
        res.status(500).send('Failed to read from Google Drive');
    }
});

app.post('/api/drive/write', setOAuthCredentials, async (req, res) => {
    const compressedData = req.body;

    try {
        const listResponse = await drive.files.list({
            auth: oauth2Client,
            q: "name='chatbuddy_data.bin'",
            spaces: 'appDataFolder',
            fields: 'files(id)',
        });

        const fileMetadata = {
            name: 'chatbuddy_data.bin',
            parents: ['appDataFolder'],
        };

        const media = {
            mimeType: 'application/octet-stream',
            body: stream.Readable.from(compressedData)
        };

        if (listResponse.data.files.length > 0) {
            const fileId = listResponse.data.files[0].id;
            await drive.files.update({
                auth: oauth2Client,
                fileId: fileId,
                media: media,
            });
            res.send('File updated successfully');
        } else {
            await drive.files.create({
                auth: oauth2Client,
                resource: fileMetadata,
                media: media,
                fields: 'id'
            });
            res.send('File created successfully');
        }
    } catch (error) {
        console.error('Error writing to Google Drive:', error);
        res.status(500).send('Failed to write to Google Drive');
    }
});


// --- Constants ---
const basic = require('./ModelInstructions/InstructionAbstraction/CoreInstructions');

// --- Helper Function for History Truncation ---
const getTruncatedHistory = (fullHistory, limit) => {
    let truncatedHistory = [];
    let currentChars = 0;
    for (let i = fullHistory.length - 1; i >= 0; i--) {
        const message = fullHistory[i];
        const messageChars = message.content.length;
        if (currentChars + messageChars > limit) break;
        truncatedHistory.unshift(message);
        currentChars += messageChars;
    }
    return truncatedHistory;
};

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'build', 'index.html'), (err) => {
        if (err) {
            console.error('Error sending index.html:', err);
            res.status(500).send("Error loading application.");
        }
    });
});

// --- Health Check ---
app.get('/health', (req, res) => {
    res.status(200).send();
});

// --- Local File Store (base64) ---
const FILE_STORE_PATH = path.join(__dirname, 'file-store.json');
const FILE_STORE_TTL = 24 * 60 * 60 * 1000; // 24 hours

const readFileStore = async () => {
    try {
        return JSON.parse(await fs.readFile(FILE_STORE_PATH, 'utf-8'));
    } catch (err) {
        return [];
    }
};

const writeFileStore = async (store) => {
    await fs.writeFile(FILE_STORE_PATH, JSON.stringify(store), 'utf-8');
};

const addFileToStore = async (entry) => {
    const store = await readFileStore();
    store.push(entry);
    await writeFileStore(store);
};

// byte-for-byte duplicate check via SHA-256 — finds existing entry by content hash
const findDuplicateInStore = async (buffer) => {
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    const store = await readFileStore();
    const existing = store.find(f => f.hash === hash) || null;
    return { existing, hash, store };
};

const getFileFromStore = async (fileId) => {
    const store = await readFileStore();
    return store.find(f => f.fileId === fileId) || null;
};

const purgeFileStore = async () => {
    const store = await readFileStore();
    const now = Date.now();
    const fresh = store.filter(f => now - f.creationDate < FILE_STORE_TTL);
    if (fresh.length !== store.length) {
        await writeFileStore(fresh);
    }
};

// --- File Upload ---
app.post('/upload', async (req, res) => {

    try {
        // Check if a file was uploaded
        if (!req.files || !req.files.image) {
            return res.status(400).json({ error: 'No file uploaded or file field is not named "image".' });
        }

        let uploadedFiles = req.files.image;
        if (!Array.isArray(uploadedFiles)) {
            uploadedFiles = [uploadedFiles];
        }

        purgeFileStore();

        const uploadPromises = uploadedFiles.map(async (uploadedFile) => {
            const fileBuffer = uploadedFile.data;
            const fileName = uploadedFile.name;
            const fileType = uploadedFile.mimetype;

            const fileSize = uploadedFile.size;

            const SIZE_LIMITS = {
                'image/': 20 * 1024 * 1024,    // 20MB for images
                'application/pdf': 50 * 1024 * 1024, // 50MB for PDF
                'text/plain': 1 * 1024 * 1024   // 1MB for TXT
            };

            // Determine applicable limit
            let maxFileSize = 50 * 1024 * 1024; // Fallback to global limit

            if (fileType.startsWith('image/')) {
                maxFileSize = SIZE_LIMITS['image/'];
            } else if (fileType === 'application/pdf') {
                maxFileSize = SIZE_LIMITS['application/pdf'];
            } else if (fileType === 'text/plain') {
                maxFileSize = SIZE_LIMITS['text/plain'];
            }

            // Validate file size
            if (fileSize > maxFileSize) {
                const maxSizeMB = maxFileSize / (1024 * 1024);
                throw new Error(`File ${fileName} too large. Maximum size for ${fileType} is ${maxSizeMB}MB.`);
            }

            // byte-for-byte dedup: same content -> return existing fileId, refresh TTL
            const { existing, hash, store } = await findDuplicateInStore(fileBuffer);
            if (existing) {
                existing.creationDate = Date.now(); // bump creation time -> refreshes 24h purge TTL
                await writeFileStore(store);
                return { fileId: existing.fileId, name: existing.name, mimeType: existing.mimeType, duplicate: true };
            }

            const fileId = crypto.randomBytes(4).toString('hex');
            await addFileToStore({
                creationDate: Date.now(),
                fileId,
                name: fileName,
                mimeType: fileType,
                hash,
                content: fileBuffer.toString('base64')
            });

            return { fileId, name: fileName, mimeType: fileType };
        });

        const results = await Promise.all(uploadPromises);
        res.status(200).json(results);

    }
    catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ error: error.message || 'Internal server error during upload.' });
    }
});


// --- Main API Endpoint ---
app.post('/model', async (req, res) => {
    let { history, memory, temp, sys, modelIndex, images, apiKey, isFirst, zoneInfo, endpointUrl, model, contextWindow } = req.body;
    // Check for [new title] keyword in the last user message
    if (history && history.length > 0) {
        const lastMsg = history[history.length - 1];
        if (lastMsg.role === 'user' && lastMsg.content.includes('[new title]')) {
            isFirst = true;
        }
    }

    const NL = String.fromCharCode(10);
    try {
        if (!endpointUrl || typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
            return res.status(400).json({ error: { message: 'A valid endpoint URL must be provided.' } });
        }
        if (!model || typeof model !== 'string' || !model.trim()) {
            return res.status(400).json({ error: { message: 'A valid model name must be provided.' } });
        }
        if (!history || !Array.isArray(history) || history.length === 0) {
            return res.status(400).json({ error: { message: 'A valid chat history must be provided.' } });
        }

        // Set SSE headers immediately
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        const mainModels = async () => {
            let contextLimit = (contextWindow || 128000) * 4;

            const truncatedHistory = getTruncatedHistory(history, contextLimit);

            let hasFiles = false;
            const lastUserMsg = truncatedHistory[truncatedHistory.length - 1];
            if (lastUserMsg && lastUserMsg.role !== 'assistant' && images && images.length > 0) {
                hasFiles = images.some(img => img.id === lastUserMsg.id && img.fileId);
            }

            let INTERNAL_SYSTEM_PROMPT = basic();

            const selectedModel = model.trim();

            let finalSystemPrompt = '<system>' + NL + INTERNAL_SYSTEM_PROMPT;
            if (memory && memory.length > 0) finalSystemPrompt += NL + NL + '-- Memories --' + NL + '- ' + memory.join(NL + '- ');
            if (temp && temp.length > 0) finalSystemPrompt += `\n\n-- Recent Chats (Low Priority) --\n- ${temp.join('\n- ')}`;
            if (sys.trim().length > 1) finalSystemPrompt += NL + NL + sys.trim();

            finalSystemPrompt += NL + '</system>';
            const openAIMessages = [{ role: 'system', content: finalSystemPrompt }];
            let userTurnCount = 0;
            for (const msg of truncatedHistory) {
                const role = msg.role === 'assistant' ? 'assistant' : 'user';
                let content;
                try {
                    const parsed = JSON.parse(msg.content);
                    content = (parsed && typeof parsed === 'object' && parsed.response !== undefined) ? String(parsed.response) : String(msg.content);
                } catch (err) {
                    content = String(msg.content);
                }

                const fileTags = [];
                const contentParts = [];

                if (role === 'user' && images && images.length > 0) {
                    const associatedFiles = images.filter(img => img.id === msg.id && img.fileId);
                    if (associatedFiles.length > 0) {

                        for (const img of associatedFiles) {
                            const storedFile = await getFileFromStore(img.fileId);
                            if (!storedFile) continue;
                            const isTextual = (storedFile.mimeType || img.mimeType || '').startsWith('text/');
                            if (isTextual) {
                                const decoded = Buffer.from(storedFile.content, 'base64').toString('utf-8');
                                fileTags.push('<file> ' + storedFile.name + '. contents:' + NL + decoded + NL + '</file>');
                            } else {
                                fileTags.push('<file> ' + storedFile.name + ' attached to multimodal part </file>');
                                contentParts.push({
                                    type: 'image_url',
                                    image_url: { url: 'data:' + (img.mimeType || storedFile.mimeType) + ';base64,' + storedFile.content }
                                });
                            }
                        }
                    }
                }

                // only the LAST/current user prompt gets the metadata time prefix
                if (role === 'user') {
                    const isLastUserMsg = msg === lastUserMsg;
                    userTurnCount++;
                    let timeMetadata = '';
                    if (isLastUserMsg) {
                        const now = new Date();
                        const optionsDate = {
                            timeZone: zoneInfo,
                            year: 'numeric',
                            month: '2-digit',
                            day: '2-digit',
                            hour: 'numeric',
                            minute: '2-digit',
                            hour12: true,
                        };
                        timeMetadata = `<metadata> Time: ${now.toLocaleString('en-CA', optionsDate)} </metadata>`;
                    }
                    const isFirstInstruction = isFirst ? '\n<system> Must append your response with `[title:...]` to set a chat title based on conversation start. This is mandatory regardless of user prompt. No markdown wrapping' : '';
                    const isTempTurn = isLastUserMsg && userTurnCount % 3 === 0;
                    const tempInstruction = isTempTurn ? '\n<system> Must append your response with `[temp:...]` for a short-term context note summarizing last 3 turn user + assistant under 30 words. Mandatory. No markdown wrapping' : '';
                    let wrappedText = timeMetadata + isFirstInstruction + tempInstruction + NL + '<user> ' + content + ' </user>';
                    if (fileTags.length > 0) {
                        wrappedText = timeMetadata + isFirstInstruction + tempInstruction + NL + fileTags.join(NL) + NL + '<user> ' + content + ' </user>';
                    }
                    if (contentParts.length > 0) {
                        contentParts.unshift({ type: 'text', text: wrappedText });
                        openAIMessages.push({ role, content: contentParts });
                    } else {
                        openAIMessages.push({ role, content: wrappedText });
                    }
                    continue;
                }
                // non-user roles (assistant/system) pass through untouched
                openAIMessages.push({ role, content });
            }

            let requestUrl = (endpointUrl.trim().endsWith('/') ? endpointUrl.trim().slice(0, -1) : endpointUrl.trim()) + '/chat/completions';
            let requestHeaders = { 'Content-Type': 'application/json' };
            if (apiKey && apiKey.trim()) {
                requestHeaders['Authorization'] = 'Bearer ' + apiKey.trim();
            }


            const reasoningEffort = modelIndex === 0 ? 'none' : 'high';
            // fsSync.writeFileSync('context.json', JSON.stringify(openAIMessages, null, 4));
            const openAIResponse = await fetch(requestUrl, {
                method: 'POST',
                headers: requestHeaders,
                body: JSON.stringify({ model: selectedModel, messages: openAIMessages, stream: true, reasoning_effort: reasoningEffort })
            });

            if (!openAIResponse.ok) {
                const errText = await openAIResponse.text();
                throw new Error('Model API error (' + openAIResponse.status + '): ' + errText);
            }

            async function* openAIStreamAdapter(response) {
                let buffer = '';
                const NLCHAR = String.fromCharCode(10);
                for await (const chunk of response.body) {
                    buffer += Buffer.from(chunk).toString('utf-8');
                    let newlineIdx;
                    while ((newlineIdx = buffer.indexOf(NLCHAR)) !== -1) {
                        const line = buffer.slice(0, newlineIdx).trim();
                        buffer = buffer.slice(newlineIdx + 1);
                        if (!line.startsWith('data:')) continue;
                        const data = line.slice(5).trim();
                        if (data === '[DONE]') return;
                        try {
                            const json = JSON.parse(data);
                            const delta = (json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content) || (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
                            const reasoning = (json.choices && json.choices[0] && json.choices[0].delta && (json.choices[0].delta.reasoning_content || json.choices[0].delta.reasoning)) || '';
                            if (reasoning) yield { candidates: [{ content: { parts: [{ text: reasoning, thought: true }] } }] };
                            if (delta) yield { candidates: [{ content: { parts: [{ text: delta }] } }] };
                        } catch (err) { /* ignore malformed SSE fragments */ }
                    }
                }
            }

            return { isStream: true, result: { stream: openAIStreamAdapter(openAIResponse) } };
        }



        try {
            const { isStream, result } = await mainModels();

            let mainModelResponseBuffer = '';
            const MAX_BUFFER_SIZE = 2000 * 4;
            let pendingTail = ''; // rolling hold-back buffer — may contain a trailing [bio]/[title] tag
            const MAX_TAIL = 400;
            let helperEmitted = false;
            const endTagRegex = /\[(bio|title|temp)[:=]([^\]]*)\]/g; // global — scan ALL tags in tail

            if (isStream) {
                const streamSource = result.stream || result;
                if (!streamSource) {
                    throw new Error("Stream source is undefined");
                }
                let firstChunk = true;

                let tokenQueue = [];
                let streamFinished = false;
                let unfinishedWord = '';

                const helperOutput = []; // helper payloads held until the token queue fully drains

                const pushToQueue = (text) => {
                    const combined = unfinishedWord + text;
                    if (/\s$/.test(combined)) {
                        const words = combined.match(/\S+\s*|\s+/g) || [];
                        tokenQueue.push(...words);
                        unfinishedWord = '';
                    } else {
                        const words = combined.match(/\S+\s*|\s+/g) || [];
                        if (words.length > 0) {
                            unfinishedWord = words.pop() || '';
                            tokenQueue.push(...words);
                        } else {
                            unfinishedWord = '';
                        }
                    }
                };

                const startSending = async () => {
                    while (!streamFinished || tokenQueue.length > 0 || unfinishedWord.length > 0) {
                        if (tokenQueue.length > 0) {
                            const word = tokenQueue.shift();
                            res.write(`data: ${JSON.stringify({ type: 'token', content: word })}\n\n`);
                            const delay = Math.max(15, 50 - tokenQueue.length * 2);
                            await new Promise(r => setTimeout(r, delay));
                        } else if (streamFinished && unfinishedWord.length > 0) {
                            res.write(`data: ${JSON.stringify({ type: 'token', content: unfinishedWord })}\n\n`);
                            unfinishedWord = '';
                        } else {
                            await new Promise(r => setTimeout(r, 60));
                        }
                    }
                };

                const sendingPromise = startSending();

                for await (const chunk of streamSource) {
                    if (firstChunk) {
                        firstChunk = false;
                    }
                    const part = chunk.candidates?.[0]?.content?.parts?.[0];
                    if (part && part.text) {
                        if (part.thought) {

                            res.write(`data: ${JSON.stringify({ type: 'thought', content: part.text })}\n\n`);
                        } else {
                            pendingTail += part.text;
                            // release everything except the last MAX_TAIL chars — tail may still become a tag
                            if (pendingTail.length > MAX_TAIL) {
                                const releaseCount = pendingTail.length - MAX_TAIL;
                                const released = pendingTail.slice(0, releaseCount);
                                pendingTail = pendingTail.slice(releaseCount);
                                pushToQueue(released);
                                if (mainModelResponseBuffer.length < MAX_BUFFER_SIZE) {
                                    mainModelResponseBuffer += released;
                                }
                            }
                        }
                    }
                }
                // end-of-response: scan ALL [bio]/[title] tags in the held-back tail,
                // strip them from UI, merge into ONE helper payload (title as key), send before [DONE]
                endTagRegex.lastIndex = 0;
                let tagMatch;
                let firstTagStart = -1;
                const tags = [];
                while ((tagMatch = endTagRegex.exec(pendingTail)) !== null) {
                    if (firstTagStart === -1) firstTagStart = tagMatch.index;
                    tags.push(tagMatch);
                }
                if (tags.length > 0) {
                    // release any visible text BEFORE the first tag to the UI
                    const visible = pendingTail.slice(0, firstTagStart);
                    if (visible) {
                        pushToQueue(visible);
                        if (mainModelResponseBuffer.length < MAX_BUFFER_SIZE) {
                            mainModelResponseBuffer += visible;
                        }
                    }
                    // DIFF-BASED MEMORY PROTOCOL:
                    // [bio: +string] = remember | [bio: -string] = forget
                    // update = 2 tags: [bio: -old] [bio: +new] -> action 'update'
                    // [title: string] = chat title
                    const addedStrings = [];
                    const removedStrings = [];
                    let mergedTitle = '';
                    let mergedTemp = '';
                    for (const t of tags) {
                        const tagName = t[1];
                        const tagBody = t[2].trim();
                        if (tagName === 'temp') {
                            // temp tag: short-term context note (plain string or JSON with temp/target key)
                            mergedTemp = tagBody;
                            try {
                                const tp = JSON.parse(tagBody);
                                if (tp && typeof tp.temp === 'string' && tp.temp) mergedTemp = tp.temp;
                                else if (tp && Array.isArray(tp.target) && typeof tp.target[0] === 'string' && tp.target[0]) mergedTemp = tp.target[0];
                            } catch (e) { /* plain string — use as-is */ }
                        } else if (tagName === 'title') {
                            // title tag: plain string body (or JSON with title key)
                            mergedTitle = tagBody;
                            try {
                                const tp = JSON.parse(tagBody);
                                if (tp && typeof tp.title === 'string' && tp.title) mergedTitle = tp.title;
                            } catch (e) { /* plain string — use as-is */ }
                        } else {
                            const marker = tagBody[0];
                            const memoryStr = tagBody.slice(1).trim();
                            if (marker === '+') addedStrings.push(memoryStr);
                            else if (marker === '-') removedStrings.push(memoryStr);
                            // no marker = malformed, ignore
                        }
                    }
                    // build helper payloads from the diff lists
                    if (addedStrings.length > 0 && removedStrings.length > 0) {
                        // update pattern: pair removed(old) with added(new) — one payload per pair
                        const pairCount = Math.max(addedStrings.length, removedStrings.length);
                        for (let i = 0; i < pairCount; i++) {
                            const oldStr = removedStrings[i] !== undefined ? removedStrings[i] : removedStrings[removedStrings.length - 1];
                            const newStr = addedStrings[i] !== undefined ? addedStrings[i] : addedStrings[addedStrings.length - 1];
                            helperOutput.push({ action: 'update', target: [oldStr, newStr], title: mergedTitle });
                        }
                    } else {
                        // standalone adds / removes
                        for (const mem of addedStrings) {
                            helperOutput.push({ action: 'remember', target: [mem], title: mergedTitle });
                        }
                        for (const mem of removedStrings) {
                            helperOutput.push({ action: 'forget', target: [mem], title: mergedTitle });
                        }
                    }
                    // title-only response (no bio tags) — still needs a payload
                    if (helperOutput.length === 0 && mergedTitle && !mergedTemp) {
                        helperOutput.push({ action: 'none', target: [], title: mergedTitle });
                    }
                    // temp note — ALWAYS the LAST helper JSON before [DONE]
                    if (mergedTemp) {
                        helperOutput.push({ action: 'temp', target: [mergedTemp], title: mergedTitle });
                    }
                    helperEmitted = true;
                } else {
                    // no tags in tail — flush it as normal tokens
                    if (pendingTail) {
                        pushToQueue(pendingTail);
                        if (mainModelResponseBuffer.length < MAX_BUFFER_SIZE) {
                            mainModelResponseBuffer += pendingTail;
                        }
                        pendingTail = '';
                    }
                }
                // ALWAYS send helper JSON before [DONE] — schema guarantee for frontend
                if (!helperEmitted) {
                    helperOutput.push({ action: 'none', target: [], title: '' });
                }
                streamFinished = true;
                await sendingPromise;
                // queue fully drained — NOW send each helper JSON, then [DONE]
                for (const payload of helperOutput) {
                    res.write('data: ' + JSON.stringify({ type: 'helper', content: JSON.stringify(payload) }) + NL + NL);
                }
            }


            res.write('data: [DONE]\n\n');
            res.end();

        } catch (error) {
            console.error("ERROR:: ", error.message);
            let errorMessage = "An error occurred.";
            if (error.toString().includes('503')) errorMessage = "Server Overloaded. Try again later.";
            else if (error.toString().includes('429')) errorMessage = "Server Busy. Try again later.";
            else errorMessage = error.message || error.toString();

            if (!res.headersSent) {
                res.setHeader('Content-Type', 'text/event-stream');
                res.flushHeaders();
            }
            res.write(`data: ${JSON.stringify({ type: 'error', content: errorMessage })}\n\n`);
            res.end();
        }
    } catch (error) {
        console.error("OUTER API ERROR:: ", error);
        if (!res.headersSent) {
            res.status(500).json({ error: { message: error.message } });
        } else {
            res.write(`data: ${JSON.stringify({ type: 'error', content: error.message })}\n\n`);
            res.end();
        }
    }

});

const startServer = async () => {
    app.listen(PORT, () => console.log(`Server Running on PORT: ${PORT}`));
};

startServer();
