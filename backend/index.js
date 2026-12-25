require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fileUpload = require('express-fileupload');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const zlib = require('zlib');
const path = require('path');

const config = require('./lib/config');
const auth = require('./lib/auth');
const storageRoutes = require('./routes/storage');
const messageRoutes = require('./routes/message');

const app = express();

// --- middleware ---
app.use(compression({
    level: 9,
    threshold: 256,
    filter: (req, res) => {
        if (req.path === '/message' || req.path === '/loadChatFiles') return false;
        return compression.filter(req, res);
    },
}));
app.use(cors({
    origin: [config.FRONTEND_URL, 'http://localhost:3000', 'http://localhost:8000'],
    credentials: true,
}));
// --- gzip request bodies (frontend -> backend direct) ---
const INFLATE_LIMIT = 4 * 1024 * 1024;
app.use((req, res, next) => {
    if (!/^(application\/json|text\/plain)/i.test(req.headers['content-type'] || '')) return next();
    if (!/\bgzip\b/i.test(req.headers['content-encoding'] || '')) return next();
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c) => {
        if (aborted) return;
        size += c.length;
        if (size > INFLATE_LIMIT) {
            aborted = true;
            res.status(413).json({ error: 'Request body too large' });
            return;
        }
        chunks.push(c);
    });
    req.on('end', () => {
        if (aborted) return;
        zlib.gunzip(Buffer.concat(chunks), (err, out) => {
            if (err) return res.status(400).json({ error: 'Invalid gzip body' });
            try {
                req.body = JSON.parse(out.toString('utf-8'));
            } catch (e) {
                return res.status(400).json({ error: 'Invalid JSON body' });
            }
            req._body = true; // tell body-parser the body is already parsed
            next();
        });
    });
    req.on('error', () => { if (!aborted) { aborted = true; next(); } });
});
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.set('trust proxy', 1);
app.use(fileUpload({
    useTempFiles: false,
    limits: { fileSize: config.LIMITS.FILE_BYTES + 1024 },
}));

// --- auth routes (/auth/*) ---
auth.registerRoutes(app);

// --- storage + chat routes ---
app.use('/', storageRoutes);
app.use('/', messageRoutes);

// --- health ---
app.get('/health', (req, res) => res.status(200).send());

// --- static frontend (production build) ---
const buildDir = path.join(__dirname, 'build');
app.use(express.static(buildDir));
app.get(/^(?!\/auth|\/api|\/health|\/load|\/save|\/delete|\/upload|\/file|\/rename|\/message).*/, (req, res) => {
    res.sendFile(path.join(buildDir, 'index.html'), (err) => {
        if (err) res.status(404).send('Not found');
    });
});

const startServer = async () => {
    app.listen(config.PORT, () => console.log(`Server Running on PORT: ${config.PORT}`));
};

startServer();
