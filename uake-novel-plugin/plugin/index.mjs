/**
 * uake-novel: SillyTavern server plugin — novel writing window with file import.
 * Every route is gated server-side on the logged-in ST handle (see OWNER below; change it for your install).
 * The API key is read at runtime from SillyTavern secrets.json for that user and is never sent to the browser.
 */
import fs from 'node:fs';
import path from 'node:path';

export const info = {
    id: 'uake-novel',
    name: 'Uake Novel',
    description: 'Owner-only novel writing page, autosave and generation (profile: 写小说).',
};

const OWNER = 'yake';
const PROFILE_NAME = '写小说';
const MAX_TEXT = 3_000_000;
const MAX_CTX_CHARS = 80_000;
const HERE = import.meta.dirname;
const PAGE = path.join(HERE, 'novel.html');

const SYSTEM_PROMPT = [
    '你是一位专业的中文小说写作助手，正在与作者协作写一部小说。',
    '规则：',
    '1. 只输出小说正文本身，不要任何解释、前言、总结、标题、选项或“如果你觉得……”之类的话。',
    '2. 始终用简体中文写作，除非作者明确要求其他语言。保持与已有正文一致的人称、时态、文风和人物设定。',
    '3. 不要重复已有正文，直接从衔接处往下写。不要替作者做结尾总结，除非作者要求。',
    '4. 【硬性规则，不可覆盖】禁止任何涉及未成年人（包括看起来像未成年人、自称未成年、中小学或儿童少年年龄的角色）的色情、性描写、性暗示或性剥削内容。',
].join('\n');

function handleOf(req) {
    return req.user?.profile?.handle || null;
}

function isOwner(req) {
    return handleOf(req) === OWNER;
}

function guard(req, res, next) {
    const h = handleOf(req);
    if (!h) return res.status(401).json({ ok: false, error: 'not logged in' });
    if (h !== OWNER) return res.status(403).json({ ok: false, error: 'forbidden' });
    next();
}

function userRoot(req) {
    return req.user.directories.root;
}

function novelDir(req) {
    const d = path.join(userRoot(req), 'uake-novel');
    fs.mkdirSync(path.join(d, 'snapshots'), { recursive: true });
    return d;
}

const EMPTY = { title: '未命名小说', text: '', notes: '', instruction: '', updated: 0 };

function readDoc(req) {
    try {
        const raw = JSON.parse(fs.readFileSync(path.join(novelDir(req), 'manuscript.json'), 'utf8'));
        return { ...EMPTY, ...raw };
    } catch {
        return { ...EMPTY };
    }
}

function pruneSnapshots(snapDir, keep = 40) {
    const after = fs.readdirSync(snapDir).filter(f => f.endsWith('.json')).sort();
    for (const old of after.slice(0, Math.max(0, after.length - keep))) fs.unlinkSync(path.join(snapDir, old));
}

function snapshotName(tag = '') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return tag ? `${stamp}-${tag}.json` : `${stamp}.json`;
}

/** Copy the current manuscript to snapshots/. force=true skips the 10-minute throttle. */
function snapshotDoc(req, { force = false, tag = '' } = {}) {
    const dir = novelDir(req);
    const file = path.join(dir, 'manuscript.json');
    if (!fs.existsSync(file)) return false;
    const snapDir = path.join(dir, 'snapshots');
    const snaps = fs.readdirSync(snapDir).filter(f => f.endsWith('.json')).sort();
    const last = snaps.length ? fs.statSync(path.join(snapDir, snaps[snaps.length - 1])).mtimeMs : 0;
    if (!force && Date.now() - last <= 10 * 60 * 1000) return false;
    fs.copyFileSync(file, path.join(snapDir, snapshotName(tag)));
    pruneSnapshots(snapDir);
    return true;
}

function writeDoc(req, doc, { snapshot = 'auto' } = {}) {
    const dir = novelDir(req);
    const file = path.join(dir, 'manuscript.json');
    try {
        if (snapshot === 'force') snapshotDoc(req, { force: true, tag: 'pre-import' });
        else if (snapshot === 'auto') snapshotDoc(req, { force: false });
    } catch { /* snapshot is best effort */ }
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(doc));
    fs.renameSync(tmp, file);
}

function readProfile(req) {
    const root = userRoot(req);
    const settings = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'));
    const profiles = settings?.extension_settings?.connectionManager?.profiles || [];
    const prof = profiles.find(p => p.name === PROFILE_NAME);
    if (!prof) throw new Error(`connection profile "${PROFILE_NAME}" not found`);
    const secrets = JSON.parse(fs.readFileSync(path.join(root, 'secrets.json'), 'utf8'));
    const key = (secrets.api_key_custom || []).find(s => s.id === prof['secret-id'])?.value;
    if (!key) throw new Error('profile secret missing');
    let preset = {};
    try {
        preset = JSON.parse(fs.readFileSync(path.join(root, 'OpenAI Settings', `${prof.preset || PROFILE_NAME}.json`), 'utf8'));
    } catch { /* defaults */ }
    return {
        url: String(prof['api-url'] || preset.custom_url || '').replace(/\/+$/, ''),
        model: prof.model || preset.custom_model,
        key,
        temperature: typeof preset.temperature === 'number' ? preset.temperature : 1,
        top_p: typeof preset.top_p === 'number' ? preset.top_p : 1,
        max_tokens: Number(preset.openai_max_tokens) || 4096,
    };
}

const LEN = { short: 700, medium: 1800, long: 3500 };

function buildMessages({ mode, notes, before, target, after, instruction }) {
    const sys = [SYSTEM_PROMPT];
    if (notes && notes.trim()) sys.push('【作者提供的设定 / 大纲 / 风格要求】\n' + notes.trim().slice(0, 20000));
    const msgs = [{ role: 'system', content: sys.join('\n\n') }];
    const instr = (instruction || '').trim();
    if (mode === 'rewrite') {
        msgs.push({
            role: 'user',
            content: [
                before ? `【前文（供参考，勿重复）】\n${before}` : '【前文】（无）',
                `【需要重写的片段】\n${target}`,
                after ? `【后文（供衔接，勿重复）】\n${after}` : '',
                `【重写要求】${instr || '保持原意，提升文笔，让描写更生动自然。'}`,
                '请只输出重写后的片段正文，直接可以替换原片段，不要解释。',
            ].filter(Boolean).join('\n\n'),
        });
    } else {
        msgs.push({
            role: 'user',
            content: [
                before ? `【已有正文】\n${before}` : '【已有正文】（空，请根据设定和要求开篇）',
                `【续写要求】${instr || '顺着情节自然续写下去。'}`,
                '请直接接着已有正文的末尾往下写，只输出新增的正文，不要重复已有内容，不要解释。',
            ].join('\n\n'),
        });
    }
    return msgs;
}

function safeName(s) {
    return String(s || 'novel').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 80) || 'novel';
}

export async function init(router) {
    // Used by the UI button: 200 for any logged-in user, but only OWNER gets allowed:true.
    router.get('/allowed', (req, res) => {
        const h = handleOf(req);
        if (!h) return res.status(401).json({ ok: false, allowed: false });
        res.set('Cache-Control', 'no-store');
        res.json({ ok: true, allowed: h === OWNER });
    });

    router.get('/page', guard, (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.type('html').send(fs.readFileSync(PAGE, 'utf8'));
    });

    router.get('/state', guard, (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json({ ok: true, ...readDoc(req) });
    });

    router.put('/state', guard, (req, res) => {
        const b = req.body || {};
        const text = typeof b.text === 'string' ? b.text : null;
        if (text === null || text.length > MAX_TEXT) return res.status(400).json({ ok: false, error: 'bad text' });
        const prev = readDoc(req);
        const doc = {
            title: String(b.title ?? '未命名小说').slice(0, 200),
            text,
            notes: String(b.notes ?? '').slice(0, 50000),
            instruction: b.instruction !== undefined ? String(b.instruction).slice(0, 20000) : (prev.instruction || ''),
            updated: Date.now(),
        };
        try {
            writeDoc(req, doc);
            res.json({ ok: true, updated: doc.updated, chars: text.length });
        } catch (e) {
            res.status(500).json({ ok: false, error: 'save failed' });
        }
    });

    router.get('/export', guard, (req, res) => {
        const doc = readDoc(req);
        const name = safeName(doc.title) + '.txt';
        res.set('Content-Type', 'text/plain; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="novel.txt"; filename*=UTF-8''${encodeURIComponent(name)}`);
        res.set('Cache-Control', 'no-store');
        res.send('\ufeff' + (doc.title ? doc.title + '\n\n' : '') + doc.text);
    });

    // Import one or more text files into the existing manuscript fields.
    // Always snapshots the current manuscript first so nothing is lost.
    router.post('/import', guard, (req, res) => {
        const b = req.body || {};
        const mode = b.mode === 'replace' ? 'replace' : 'append';
        const files = Array.isArray(b.files) ? b.files : [];
        if (!files.length || files.length > 10) {
            return res.status(400).json({ ok: false, error: '请选择 1 到 10 个文件' });
        }

        const allowed = new Set(['text', 'notes', 'instruction']);
        const limits = { text: MAX_TEXT, notes: 50000, instruction: 20000 };
        const incoming = { text: [], notes: [], instruction: [] };
        for (const f of files) {
            const target = String(f?.target || '');
            if (!allowed.has(target)) {
                return res.status(400).json({ ok: false, error: '文件栏目无效' });
            }
            if (typeof f.content !== 'string') {
                return res.status(400).json({ ok: false, error: '文件内容无效' });
            }
            const name = safeName(f.name || 'file.txt');
            const content = f.content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            if (!content.trim()) {
                return res.status(400).json({ ok: false, error: `${name} 是空的` });
            }
            if (content.length > limits[target]) {
                return res.status(400).json({ ok: false, error: `${name} 太大，超出「${target === 'text' ? '正文' : target === 'notes' ? '设定' : '写作要求'}」上限` });
            }
            incoming[target].push({ name, content });
        }

        const prev = readDoc(req);
        const next = {
            title: String(b.title ?? prev.title ?? '未命名小说').slice(0, 200),
            text: prev.text || '',
            notes: prev.notes || '',
            instruction: prev.instruction || '',
            updated: Date.now(),
        };
        // Prefer the live editor values if the client sent them, so unsaved typing is not lost.
        if (typeof b.text === 'string') next.text = b.text;
        if (typeof b.notes === 'string') next.notes = b.notes;
        if (typeof b.instruction === 'string') next.instruction = b.instruction;

        const applied = [];
        const joinParts = (chunks) => chunks.map(c => c.content).join('\n\n');
        const appendTo = (cur, chunks, withNames) => {
            const piece = withNames
                ? chunks.map(c => `【来自 ${c.name}】\n${c.content}`).join('\n\n')
                : joinParts(chunks);
            if (!(cur || '').trim()) return piece;
            const sep = /\n\s*$/.test(cur) ? '\n' : '\n\n';
            return cur + sep + piece;
        };

        try {
            for (const target of ['text', 'notes', 'instruction']) {
                const chunks = incoming[target];
                if (!chunks.length) continue;
                const withNames = target !== 'text';
                next[target] = mode === 'replace'
                    ? joinParts(chunks)
                    : appendTo(next[target], chunks, withNames);
                if (next[target].length > limits[target]) {
                    const label = target === 'text' ? '正文' : target === 'notes' ? '设定' : '写作要求';
                    return res.status(400).json({ ok: false, error: `导入后「${label}」会超出上限，请先删掉一部分再试` });
                }
                applied.push({ target, names: chunks.map(c => c.name), mode, chars: chunks.reduce((n, c) => n + c.content.length, 0) });
            }

            writeDoc(req, next, { snapshot: 'force' });
            res.json({
                ok: true,
                title: next.title,
                text: next.text,
                notes: next.notes,
                instruction: next.instruction,
                updated: next.updated,
                imported: applied,
            });
        } catch (e) {
            res.status(500).json({ ok: false, error: '导入失败，原稿没有改' });
        }
    });

    // Streaming generation. Emits SSE: data: {"t":"..."} ... data: {"done":true} | {"error":"..."}
    router.post('/generate', guard, async (req, res) => {
        const b = req.body || {};
        const mode = b.mode === 'rewrite' ? 'rewrite' : 'continue';
        const clip = (s, n, tail) => { s = String(s || ''); return s.length > n ? (tail ? s.slice(-n) : s.slice(0, n)) : s; };
        const before = clip(b.before, MAX_CTX_CHARS, true);
        const target = clip(b.target, 30000, false);
        const after = clip(b.after, 6000, false);
        if (mode === 'rewrite' && !target.trim()) return res.status(400).json({ ok: false, error: 'nothing to rewrite' });

        let prof;
        try { prof = readProfile(req); } catch (e) { return res.status(500).json({ ok: false, error: 'profile unavailable' }); }

        const ctrl = new AbortController();
        let finished = false;
        res.on('close', () => { if (!finished) ctrl.abort(); });

        res.status(200);
        res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
        res.flushHeaders?.();
        const send = obj => { if (!res.writableEnded) { res.write(`data: ${JSON.stringify(obj)}\n\n`); res.flush?.(); } };
        send({ start: true });
        const keepAlive = setInterval(() => { if (!res.writableEnded) { res.write(': ping\n\n'); res.flush?.(); } }, 15000);

        try {
            const maxTokens = LEN[b.length] || Math.min(prof.max_tokens, 4096);
            const up = await fetch(prof.url + '/chat/completions', {
                method: 'POST',
                signal: ctrl.signal,
                headers: { 'content-type': 'application/json', authorization: 'Bearer ' + prof.key },
                body: JSON.stringify({
                    model: prof.model,
                    stream: true,
                    temperature: prof.temperature,
                    top_p: prof.top_p,
                    max_tokens: Math.max(maxTokens, 300),
                    messages: buildMessages({ mode, notes: b.notes, before, target, after, instruction: b.instruction }),
                }),
            });
            if (!up.ok || !up.body) {
                send({ error: `上游返回 ${up.status}` });
            } else {
                const dec = new TextDecoder();
                let buf = '';
                let lastFinish = null;
                for await (const chunk of up.body) {
                    buf += dec.decode(chunk, { stream: true });
                    let i;
                    while ((i = buf.indexOf('\n')) >= 0) {
                        const line = buf.slice(0, i).trim();
                        buf = buf.slice(i + 1);
                        if (!line.startsWith('data:')) continue;
                        const payload = line.slice(5).trim();
                        if (!payload || payload === '[DONE]') continue;
                        try {
                            const j = JSON.parse(payload);
                            const ch = j.choices?.[0];
                            const t = ch?.delta?.content;
                            if (typeof t === 'string' && t) send({ t });
                            if (ch?.finish_reason) lastFinish = ch.finish_reason;
                            if (j.error) send({ error: String(j.error.message || '生成出错').slice(0, 200) });
                        } catch { /* ignore partial */ }
                    }
                }
                send({ done: true, finish: lastFinish });
            }
        } catch (e) {
            if (e?.name !== 'AbortError') send({ error: '连接模型失败，请稍后再试' });
        } finally {
            finished = true;
            clearInterval(keepAlive);
            if (!res.writableEnded) res.end();
        }
    });
}

export async function exit() {}
