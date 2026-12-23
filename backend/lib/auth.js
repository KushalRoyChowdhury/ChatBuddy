const { google } = require('googleapis');
const config = require('./config');
const cache = require('./cache');

const oauth2Client = new google.auth.OAuth2(config.CLIENT_ID, config.CLIENT_SECRET, config.CALLBACK_URL);

const isProd = config.IS_PROD;
const cookieBase = { httpOnly: true, sameSite: isProd ? 'lax' : 'lax', secure: isProd, path: '/' };

// access token cache keyed by refresh token
const tokenCache = new Map(); // refreshToken -> { accessToken, expiry }

function cacheKey(refreshToken) {
    return refreshToken;
}

function setSessionCookies(res, tokens, email) {
    res.cookie('access_token', tokens.access_token, { ...cookieBase, maxAge: 60 * 60 * 1000 });
    if (tokens.refresh_token) {
        res.cookie('refresh_token', tokens.refresh_token, { ...cookieBase, maxAge: 30 * 24 * 60 * 60 * 1000 });
    }
    if (email) {
        res.cookie('user_email', email, { ...cookieBase, httpOnly: false, maxAge: 30 * 24 * 60 * 60 * 1000 });
    }
}

function clearSessionCookies(res) {
    res.clearCookie('access_token', { path: '/' });
    res.clearCookie('refresh_token', { path: '/' });
    res.clearCookie('user_email', { path: '/' });
}

async function fetchProfile(auth) {
    const oauth2 = google.oauth2({ auth, version: 'v2' });
    const { data } = await oauth2.userinfo.get();
    return data;
}

async function getAccessToken(refreshToken) {
    const cached = tokenCache.get(refreshToken);
    if (cached && cached.expiry > Date.now() + 60 * 1000) {
        return cached.accessToken;
    }
    const auth = new google.auth.OAuth2(config.CLIENT_ID, config.CLIENT_SECRET, config.CALLBACK_URL);
    auth.setCredentials({ refresh_token: refreshToken });
    const { credentials } = await auth.refreshAccessToken();
    const accessToken = credentials.access_token;
    const expiry = credentials.expiry_date || Date.now() + 3600000;
    tokenCache.set(refreshToken, { accessToken, expiry });
    return accessToken;
}

function makeDrive(ctx) {
    return google.drive({ version: 'v3', auth: ctx.auth });
}

// Middleware: validates refresh cookie, refreshes access token, attaches req.ctx
async function requireAuth(req, res, next) {
    const refreshToken = req.cookies && req.cookies.refresh_token;
    if (!refreshToken) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    try {
        const accessToken = await getAccessToken(refreshToken);
        const auth = new google.auth.OAuth2(config.CLIENT_ID, config.CLIENT_SECRET, config.CALLBACK_URL);
        auth.setCredentials({ access_token: accessToken, refresh_token: refreshToken });

        const key = cacheKey(refreshToken);
        const ctx = cache.get(key, refreshToken);
        ctx.auth = auth;
        ctx.drive = () => makeDrive(ctx);

        // one-shot legacy blob migration on first authenticated request
        if (!ctx.migrationChecked) {
                ctx.migrationChecked = true;
                try {
                        await require('./migrate').run(ctx);
                } catch (e) {
                        console.error('migration failed:', e.message);
                }
        }

        req.ctx = ctx;
        return next();
    } catch (error) {
        console.error('Auth refresh failed:', error.message);
        tokenCache.delete(refreshToken);
        cache.drop(refreshToken);
        clearSessionCookies(res);
        return res.status(401).json({ error: 'Authentication expired. Please log in again.' });
    }
}

function registerRoutes(app) {
    app.get('/auth/google', async (req, res) => {
        try {
            const refreshToken = req.cookies && req.cookies.refresh_token;
            const opts = { access_type: 'offline', scope: config.SCOPES };
            if (refreshToken) {
                // logged in already — skip consent, keep account hint
                const email = req.cookies.user_email;
                if (email) opts.login_hint = email;
            } else {
                opts.prompt = 'consent';
            }
            res.redirect(oauth2Client.generateAuthUrl(opts));
        } catch (error) {
            console.error('Error generating auth URL:', error);
            res.redirect(oauth2Client.generateAuthUrl({ access_type: 'offline', scope: config.SCOPES, prompt: 'consent' }));
        }
    });

    app.get('/auth/google/callback', async (req, res) => {
        try {
            const { code } = req.query;
            const { tokens } = await oauth2Client.getToken(code);
            const auth = new google.auth.OAuth2(config.CLIENT_ID, config.CLIENT_SECRET, config.CALLBACK_URL);
            auth.setCredentials(tokens);
            let email = null;
            try {
                const profile = await fetchProfile(auth);
                email = profile.email;
            } catch (e) { /* profile is optional here */ }
            setSessionCookies(res, tokens, email);
            res.redirect(config.FRONTEND_URL);
        } catch (error) {
            console.error('Error getting tokens:', error);
            res.redirect(config.FRONTEND_URL);
        }
    });

    app.get('/auth/status', (req, res) => {
        const ok = !!(req.cookies && req.cookies.refresh_token);
        res.json({ isAuthenticated: ok });
    });

    app.get('/auth/logout', async (req, res) => {
        const refreshToken = req.cookies && req.cookies.refresh_token;
        if (refreshToken) {
            tokenCache.delete(refreshToken);
            cache.drop(refreshToken);
        }
        clearSessionCookies(res);
        res.json({ success: true });
    });

    app.get('/auth/user', requireAuth, async (req, res) => {
        try {
            const ctx = req.ctx;
            if (ctx.profile.data) return res.json(ctx.profile.data);
            const profile = await fetchProfile(ctx.auth);
            ctx.profile = { data: profile, at: Date.now() };
            res.json(profile);
        } catch (error) {
            console.error('Error fetching user data:', error);
            res.status(500).json({ error: 'Failed to fetch user data' });
        }
    });
}

module.exports = { requireAuth, registerRoutes, fetchProfile, oauth2Client };
