require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fileUpload = require('express-fileupload');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const path = require('path');

const config = require('./lib/config');
const auth = require('./lib/auth');
const storageRoutes = require('./routes/storage');
const messageRoutes = require('./routes/message');

const app = express();

// --- middleware ---
app.use(compression({
    level: 9,
    filter: (req, res) => {
        if (req.path === '/message' || req.path === '/loadChatFiles') return false;
        return compression.filter(req, res);
    },
}));
app.use(cors({
    origin: [config.FRONTEND_URL, 'http://localhost:3000', 'http://localhost:8000'],
    credentials: true,
}));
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
