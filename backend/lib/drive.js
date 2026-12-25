const { Readable } = require('stream');
const zlib = require('zlib');
const config = require('./config');

const GZIP_MIME = 'application/gzip';

// gzip magic bytes 0x1f 0x8b -> compressed payload
function isGzip(buf) {
    return Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

// decode a stored buffer back into a JSON value (auto-detects gzip vs legacy raw)
function parseStoredJson(buf) {
    try {
        const text = isGzip(buf) ? zlib.gunzipSync(buf).toString('utf-8') : buf.toString('utf-8');
        return JSON.parse(text);
    } catch (e) {
        return null;
    }
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

function spaces() {
    return config.DRIVE_MODE === 'appdata' ? 'appDataFolder' : 'drive';
}

function escapeQuery(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function listChildren(ctx, parentId, name, mimeType) {
    const drive = ctx.drive();
    const q = [`'${parentId}' in parents`, 'trashed = false'];
    if (name) q.unshift(`name = '${escapeQuery(name)}'`);
    if (mimeType) q.push(`mimeType = '${mimeType}'`);

    const files = [];
    let pageToken;
    do {
        const res = await drive.files.list({
            q: q.join(' and '),
            spaces: spaces(),
            fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, size)',
            pageSize: 1000,
            pageToken,
        });
        files.push(...(res.data.files || []));
        pageToken = res.data.nextPageToken;
    } while (pageToken);
    return files;
}

async function findChild(ctx, parentId, name, mimeType) {
    const files = await listChildren(ctx, parentId, name, mimeType);
    return files[0] || null;
}

async function createFolder(ctx, parentId, name) {
    const drive = ctx.drive();
    const res = await drive.files.create({
        resource: { name, mimeType: FOLDER_MIME, parents: [parentId] },
        fields: 'id, name',
    });
    return res.data;
}

async function ensureFolder(ctx, parentId, name) {
    const existing = await findChild(ctx, parentId, name, FOLDER_MIME);
    if (existing) return existing.id;
    const created = await createFolder(ctx, parentId, name);
    return created.id;
}

// resolve the app root: 'appDataFolder' in prod, /chatbuddyData in dev
async function ensureRoot(ctx) {
    if (ctx.rootId) return ctx.rootId;
    if (config.DRIVE_MODE === 'appdata') {
        ctx.rootId = 'appDataFolder';
        return ctx.rootId;
    }
    const existing = await findChild(ctx, 'root', config.DRIVE_FOLDER, FOLDER_MIME);
    ctx.rootId = existing ? existing.id : (await createFolder(ctx, 'root', config.DRIVE_FOLDER)).id;
    return ctx.rootId;
}

async function ensureSubfolder(ctx, name) {
    if (ctx.sub[name]) return ctx.sub[name];
    const rootId = await ensureRoot(ctx);
    const id = await ensureFolder(ctx, rootId, name);
    ctx.sub[name] = id;
    return id;
}

async function readMedia(ctx, fileId) {
    const drive = ctx.drive();
    const res = await drive.files.get(
        { fileId, alt: 'media' },
        { responseType: 'arraybuffer' }
    );
    return Buffer.from(res.data);
}

async function readJson(ctx, parentId, name) {
    const file = await findChild(ctx, parentId, name);
    if (!file) return null;
    const buf = await readMedia(ctx, file.id);
    return parseStoredJson(buf);
}

// read a specific Drive file id and decode it as (possibly gzipped) JSON
async function readJsonFile(ctx, fileId) {
    const buf = await readMedia(ctx, fileId);
    return parseStoredJson(buf);
}

async function writeMedia(ctx, parentId, name, buffer, mimeType, existingFileId) {
    const drive = ctx.drive();
    const media = { mimeType, body: Readable.from([buffer]) };
    if (existingFileId) {
        const res = await drive.files.update({ fileId: existingFileId, media, fields: 'id, modifiedTime' });
        return { id: res.data.id || existingFileId, modifiedTime: res.data.modifiedTime || null };
    }
    const res = await drive.files.create({
        resource: { name, parents: [parentId] },
        media,
        fields: 'id, modifiedTime',
    });
    return { id: res.data.id, modifiedTime: res.data.modifiedTime || null };
}

async function writeJson(ctx, parentId, name, obj) {
    const existing = await findChild(ctx, parentId, name);
    const raw = Buffer.from(JSON.stringify(obj), 'utf-8');
    const buf = zlib.gzipSync(raw, { level: 9 });
    return writeMedia(ctx, parentId, name, buf, GZIP_MIME, existing && existing.id);
}

async function writeBinary(ctx, parentId, name, buffer, mimeType) {
    return writeMedia(ctx, parentId, name, buffer, mimeType || 'application/octet-stream', null);
}

async function deleteById(ctx, fileId) {
    const drive = ctx.drive();
    try {
        await drive.files.delete({ fileId });
    } catch (error) {
        if (error.code !== 404) throw error;
    }
}

async function deleteFolder(ctx, folderId) {
    const children = await listChildren(ctx, folderId);
    for (const child of children) {
        if (child.mimeType === FOLDER_MIME) {
            await deleteFolder(ctx, child.id);
        } else {
            await deleteById(ctx, child.id);
        }
    }
    await deleteById(ctx, folderId);
}

async function getFileMeta(ctx, fileId) {
    const drive = ctx.drive();
    const res = await drive.files.get({
        fileId,
        fields: 'id, name, mimeType, modifiedTime, size',
    });
    return res.data;
}

module.exports = {
    FOLDER_MIME,
    listChildren,
    findChild,
    ensureFolder,
    ensureRoot,
    ensureSubfolder,
    readMedia,
    readJson,
    readJsonFile,
    writeJson,
    writeBinary,
    deleteById,
    deleteFolder,
    getFileMeta,
};
