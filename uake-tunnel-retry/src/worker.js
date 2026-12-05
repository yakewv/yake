const RETRY_DELAYS_MS = [500, 1000, 1500, 2000, 3000, 3000, 4000];
const RETRY_STATUSES = new Set([530, 502, 503, 504]);

// Unhashed SillyTavern assets can change during testing; hashed /static/ files are immutable.
const ST_TTL_SECONDS = 14400;
const HASHED_TTL_SECONDS = 604800;

const STATIC_PREFIXES = [
  "/scripts/",
  "/css/",
  "/lib/",
  "/img/",
  "/webfonts/",
  "/sounds/",
  "/static/",
];

const STATIC_EXACT = new Set([
  "/lib.js",
  "/script.js",
  "/style.css",
  "/favicon.ico",
  "/robots.txt",
  "/manifest.json",
  "/st.ico",
  "/st-launcher.ico",
  "/uake-simple.js",
]);

const STATIC_EXT =
  /\.(?:js|mjs|cjs|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|ico|mp3|wav|ogg|wasm)$/i;

const UNCACHED_PREFIXES = ["/api/", "/csrf", "/login", "/callback", "/oauth", "/characters/", "/user avatars/", "/user%20avatars/", "/backgrounds/", "/user/", "/assets/", "/thumbnail", "/relay"];
const UNCACHED_EXACT = new Set(["/", "/login", "/login.html", "/index.html", "/logout"]);
const UNCACHED_NAMES = new Set(["user.css"]);

const FALLBACK_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="5">
  <title>正在重连</title>
</head>
<body>
  <p>服务器正在重连，几秒后自动刷新</p>
  <script>setTimeout(function () { location.reload(); }, 5000);</script>
</body>
</html>`;

function isUpgradeRequest(request) {
  const upgrade = request.headers.get("Upgrade");
  return Boolean(upgrade && upgrade.toLowerCase() !== "undefined");
}

function wantsHtml(request) {
  const accept = request.headers.get("Accept") || "";
  return accept.includes("text/html");
}

function fallbackPage() {
  return new Response(FALLBACK_HTML, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function jsonError() {
  return new Response(JSON.stringify({ error: "upstream unavailable" }), {
    status: 503,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasRequestBody(request) {
  const method = request.method.toUpperCase();
  return method !== "GET" && method !== "HEAD";
}

async function makeRecreate(request) {
  if (!hasRequestBody(request)) {
    return () => new Request(request, { redirect: "manual" });
  }
  const body = await request.arrayBuffer();
  return () => new Request(request, { body, redirect: "manual" });
}

async function abandon(response) {
  try {
    await response.body?.cancel();
  } catch {
    // ignore
  }
}

function pathnameOf(request) {
  try {
    return new URL(request.url).pathname;
  } catch {
    return "";
  }
}

function isCacheableStatic(request) {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  const pathname = pathnameOf(request);
  if (!pathname) return false;
  const lower = pathname.toLowerCase();
  if (UNCACHED_EXACT.has(lower)) return false;
  if (UNCACHED_PREFIXES.some((prefix) => lower.startsWith(prefix))) return false;
  if (lower.endsWith(".html")) return false;
  const base = lower.split("/").pop();
  if (UNCACHED_NAMES.has(base)) return false;
  if (STATIC_EXACT.has(pathname) || STATIC_EXACT.has(lower)) return true;
  if (STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix) || lower.startsWith(prefix))) {
    return true;
  }
  return STATIC_EXT.test(pathname);
}

function ttlFor(pathname) {
  return pathname.startsWith("/static/") ? HASHED_TTL_SECONDS : ST_TTL_SECONDS;
}

function cacheControlFor(pathname) {
  const ttl = ttlFor(pathname);
  if (pathname.startsWith("/static/")) {
    return `public, max-age=${ttl}, s-maxage=${ttl}, immutable`;
  }
  return `public, max-age=${ttl}, s-maxage=${ttl}, stale-while-revalidate=86400`;
}

function staticCacheKey(request) {
  const url = new URL(request.url);
  return new Request(url.toString(), {
    method: "GET",
    headers: {
      "Accept-Encoding": request.headers.get("Accept-Encoding") || "",
    },
  });
}

function withCacheHeaders(response, pathname, cacheStatus) {
  const headers = new Headers(response.headers);
  headers.delete("Set-Cookie");
  headers.set("Cache-Control", cacheControlFor(pathname));
  headers.set("X-Uake-Cache", cacheStatus);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function fetchOrigin(request, { cacheTtl } = {}) {
  const cf = cacheTtl
    ? {
        cacheEverything: true,
        cacheTtl,
        cacheTtlByStatus: { "200-299": cacheTtl, "404": 60, "500-599": 0 },
      }
    : undefined;
  return fetch(request, cf ? { cf, redirect: "manual" } : { redirect: "manual" });
}

async function fetchWithRetry(request, { cacheTtl } = {}) {
  const recreate = await makeRecreate(request);
  let lastResponse = null;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await sleep(RETRY_DELAYS_MS[attempt - 1]);
    }
    try {
      const response = await fetchOrigin(recreate(), { cacheTtl });
      if (!RETRY_STATUSES.has(response.status)) {
        if (lastResponse) await abandon(lastResponse);
        return response;
      }
      if (lastResponse) await abandon(lastResponse);
      lastResponse = response;
    } catch {
      if (lastResponse) {
        await abandon(lastResponse);
        lastResponse = null;
      }
    }
  }

  if (request.method.toUpperCase() === "GET" && wantsHtml(request)) {
    if (lastResponse) await abandon(lastResponse);
    return fallbackPage();
  }

  if (lastResponse) return lastResponse;
  return jsonError();
}

async function fetchStatic(request, ctx) {
  const pathname = pathnameOf(request);
  const cache = caches.default;
  const cacheKey = staticCacheKey(request);
  const cached = await cache.match(cacheKey);
  if (cached) {
    return withCacheHeaders(cached, pathname, "HIT");
  }

  const response = await fetchWithRetry(request, { cacheTtl: ttlFor(pathname) });
  if (request.method.toUpperCase() !== "GET" || !response.ok) {
    const headers = new Headers(response.headers);
    headers.set("X-Uake-Cache", "BYPASS");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  const out = withCacheHeaders(response, pathname, "MISS");
  ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
}


const RELAY_PREFIX = "/relay/v1";
// Public OpenAI-compatible upstream host (not a secret). Override with env.RELAY_UPSTREAM.
const DEFAULT_RELAY_UPSTREAM = "https://api.daitu.cc";

function relayUpstreamBase(env) {
  const v = typeof env?.RELAY_UPSTREAM === "string" ? env.RELAY_UPSTREAM.trim() : "";
  return v || DEFAULT_RELAY_UPSTREAM;
}
const RELAY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "cookie",
  "set-cookie",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "cf-ew-via",
  "cdn-loop",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
  "true-client-ip",
]);

// Default allow-list for when the browser omits Access-Control-Request-Headers.
// Chatbox / OpenAI Stainless clients send x-stainless-* (and sometimes anthropic-*).
// WebKit rejects the preflight if a requested header is missing from Allow-Headers.
const RELAY_DEFAULT_ALLOW_HEADERS = [
  "Authorization",
  "Content-Type",
  "Accept",
  "Origin",
  "User-Agent",
  "X-Requested-With",
  "X-Api-Key",
  "X-Api-Version",
  "OpenAI-Beta",
  "OpenAI-Organization",
  "OpenAI-Project",
  "Anthropic-Version",
  "Anthropic-Beta",
  "X-Stainless-Lang",
  "X-Stainless-Package-Version",
  "X-Stainless-OS",
  "X-Stainless-Arch",
  "X-Stainless-Runtime",
  "X-Stainless-Runtime-Version",
  "X-Stainless-Retry-Count",
  "X-Stainless-Timeout",
  "X-Stainless-Helper-Method",
  "X-Title",
  "HTTP-Referer",
].join(", ");

const RELAY_ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD";
const RELAY_STRIP_RESPONSE = new Set([
  "cross-origin-resource-policy",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "x-frame-options",
  "content-security-policy",
]);

function relayCorsHeaders(request, extra = {}) {
  const origin = (request.headers.get("Origin") || "").trim();
  // Echo the request Origin (including capacitor://localhost and the literal
  // "null") so picky WebKit builds accept custom-scheme Capacitor origins.
  // Fall back to * when Origin is absent.
  const allowOrigin = origin || "*";
  const requested = (request.headers.get("Access-Control-Request-Headers") || "").trim();
  const allowHeaders = requested || RELAY_DEFAULT_ALLOW_HEADERS;
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": RELAY_ALLOW_METHODS,
    "Access-Control-Allow-Headers": allowHeaders,
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers": "*",
    "Vary": "Origin, Access-Control-Request-Headers, Access-Control-Request-Method",
    "Cache-Control": "no-store",
    ...extra,
  };
}

function isRelayPath(pathname) {
  return pathname === "/relay" || pathname.startsWith("/relay/");
}

function isRelayV1(pathname) {
  return pathname === RELAY_PREFIX || pathname.startsWith(RELAY_PREFIX + "/");
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ea = enc.encode(String(a ?? ""));
  const eb = enc.encode(String(b ?? ""));
  const len = Math.max(ea.length, eb.length, 1);
  let out = ea.length ^ eb.length;
  for (let i = 0; i < len; i++) {
    out |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  }
  return out === 0;
}

function bearerToken(request) {
  const h = request.headers.get("Authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : "";
}

function isAllowedRelayKey(token, env) {
  const k1 = typeof env.ST_API_KEY === "string" ? env.ST_API_KEY : "";
  const k2 = typeof env.ST_CHAT_API_KEY === "string" ? env.ST_CHAT_API_KEY : "";
  // Compare both slots even when one is empty, so timing stays flatter.
  const a = k1.length ? timingSafeEqualStr(token, k1) : timingSafeEqualStr(token, "\0");
  const b = k2.length ? timingSafeEqualStr(token, k2) : timingSafeEqualStr(token, k1 || "\0");
  if (!token) return false;
  return (k1.length && a) || (k2.length && b);
}

function relayJson(request, status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: relayCorsHeaders(request, {
      "Content-Type": "application/json; charset=utf-8",
    }),
  });
}

const RELAY_PING_MS = 3000;

function wantsRelayStream(accept, rawBody) {
  const acc = (accept || "").toLowerCase();
  if (acc.includes("text/event-stream")) return true;
  if (!rawBody) return false;
  try {
    const obj = JSON.parse(new TextDecoder().decode(rawBody));
    return Boolean(obj && obj.stream);
  } catch {
    return false;
  }
}

function modelFromBody(rawBody) {
  if (!rawBody) return "unknown";
  try {
    const obj = JSON.parse(new TextDecoder().decode(rawBody));
    const m = obj && obj.model;
    return typeof m === "string" && m ? m : "unknown";
  } catch {
    return "unknown";
  }
}

function sanitizeLogText(s) {
  return String(s || "")
    .replace(/(Bearer\s+)[A-Za-z0-9._+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(/((?:sk-|api[_-]?key|token)[=:\s]+)[A-Za-z0-9._+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function extractUpstreamMessage(text, status) {
  const t = String(text || "").trim();
  if (!t) return `upstream HTTP ${status || "error"}`;
  const lower = t.toLowerCase();
  if (lower.startsWith("<!") || lower.includes("<html")) {
    const title = t.match(/<title>([^<]+)<\/title>/i);
    if (title && title[1]) return title[1].replace(/\s+/g, " ").trim().slice(0, 200);
    return `upstream HTTP ${status || "error"}`;
  }
  if (t.startsWith("data:")) {
    const dataLines = t.split(/\r?\n/).filter((l) => l.startsWith("data:"));
    for (const line of dataLines) {
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const obj = JSON.parse(payload);
        const inner = extractUpstreamMessage(JSON.stringify(obj), status);
        if (inner) return inner;
      } catch {
        // fall through
      }
    }
  }
  try {
    const obj = JSON.parse(t);
    const msg = obj?.error?.message || obj?.message || obj?.error;
    if (typeof msg === "string" && msg.trim()) {
      return extractUpstreamMessage(msg, status);
    }
  } catch {
    // not json
  }
  return t.replace(/\s+/g, " ").slice(0, 200);
}

function visibleUserText(message) {
  return `[上游错误] ${message || "unknown error"}`;
}

function streamVisibleErrorSse(message, model) {
  const created = Math.floor(Date.now() / 1000);
  const mid = model || "unknown";
  const text = visibleUserText(message);
  const contentChunk = {
    id: "chatcmpl-relay-error",
    object: "chat.completion.chunk",
    created,
    model: mid,
    choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
  };
  const stopChunk = {
    id: "chatcmpl-relay-error",
    object: "chat.completion.chunk",
    created,
    model: mid,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  return (
    `data: ${JSON.stringify(contentChunk)}\n\n` +
    `data: ${JSON.stringify(stopChunk)}\n\n` +
    "data: [DONE]\n\n"
  );
}

function completionVisibleError(message, model) {
  return {
    id: "chatcmpl-relay-error",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: model || "unknown",
    choices: [{
      index: 0,
      message: { role: "assistant", content: visibleUserText(message) },
      finish_reason: "stop",
    }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

function streamKeepaliveSse(model) {
  return `data: ${JSON.stringify({
    id: "chatcmpl-relay-keepalive",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: model || "unknown",
    choices: [{ index: 0, delta: { content: "" }, finish_reason: null }],
  })}\n\n`;
}

function looksLikeSse(text) {
  const t = String(text || "").trimStart();
  return t.startsWith("data:") || t.startsWith("event:") || t.startsWith("id:") || t.startsWith(":");
}

function rewriteSseEvent(rawEvent, model) {
  const ev = rawEvent.replace(/\r\n/g, "\n");
  const dataLines = ev.split("\n").filter((l) => l.startsWith("data:"));
  if (!dataLines.length) {
    return { kind: "other", text: ev + "\n\n" };
  }
  const data = dataLines.map((l) => l.slice(5).replace(/^\s/, "")).join("\n").trim();
  if (data === "[DONE]") return { kind: "done", text: "data: [DONE]\n\n" };
  try {
    const obj = JSON.parse(data);
    if (obj && obj.error) {
      const msg = extractUpstreamMessage(JSON.stringify(obj), obj.error?.code || 502);
      return { kind: "error", text: streamVisibleErrorSse(msg, obj.model || model), message: msg };
    }
  } catch {
    // keep original event
  }
  return { kind: "data", text: ev + "\n\n" };
}

function logRelay(info) {
  try {
    const safe = {
      stream: Boolean(info.stream),
      model: info.model || "unknown",
      upstreamStatus: info.upstreamStatus ?? null,
      upstreamTtfbMs: info.upstreamTtfbMs ?? null,
      bytesForwarded: info.bytesForwarded ?? 0,
      error: info.error ? sanitizeLogText(info.error) : null,
    };
    console.log("relay", JSON.stringify(safe));
  } catch {
    console.log("relay", "log-failed");
  }
}

async function writeSafe(writer, bytes) {
  try {
    await writer.write(bytes);
    return true;
  } catch {
    return false;
  }
}

async function closeSafe(writer) {
  try {
    await writer.close();
  } catch {
    // already closed or client gone
  }
}

async function pipeRelayWithKeepalive(writer, upstreamUrl, init, isStream, model) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const t0 = Date.now();
  let upstreamStatus = null;
  let upstreamTtfbMs = null;
  let bytesForwarded = 0;
  let errorText = null;
  let stoppedPing = false;
  let closed = false;
  let writeChain = Promise.resolve(true);

  const enqueueWrite = (bytes) => {
    writeChain = writeChain.then(async (prev) => {
      if (closed || prev === false) return false;
      const ok = await writeSafe(writer, bytes);
      if (!ok) closed = true;
      if (ok) bytesForwarded += bytes.byteLength ?? bytes.length ?? 0;
      return ok;
    }).catch(() => {
      closed = true;
      return false;
    });
    return writeChain;
  };

  const pingChunk = isStream ? streamKeepaliveSse(model) : " ";
  const ping = () => {
    if (stoppedPing || closed) return;
    enqueueWrite(encoder.encode(isStream ? streamKeepaliveSse(model) : pingChunk));
  };

  ping();
  const pingTimer = setInterval(ping, RELAY_PING_MS);

  const stopPing = async () => {
    stoppedPing = true;
    clearInterval(pingTimer);
    await writeChain;
  };

  const finishVisibleStreamError = async (message) => {
    errorText = message;
    await enqueueWrite(encoder.encode(streamVisibleErrorSse(message, model)));
    await closeSafe(writer);
    closed = true;
  };

  const finishVisibleJsonError = async (message) => {
    errorText = message;
    await enqueueWrite(encoder.encode(JSON.stringify(completionVisibleError(message, model))));
    await closeSafe(writer);
    closed = true;
  };

  try {
    const upstreamResp = await fetch(upstreamUrl, init);
    upstreamStatus = upstreamResp.status || 502;
    upstreamTtfbMs = Date.now() - t0;

    if (!upstreamResp.body) {
      await stopPing();
      const msg = `empty upstream HTTP ${upstreamStatus}`;
      if (isStream) await finishVisibleStreamError(msg);
      else await finishVisibleJsonError(msg);
      return;
    }

    // Buffer until we know whether this is SSE or a JSON/HTML error body.
    const reader = upstreamResp.body.getReader();
    let preview = "";
    const prelude = [];
    while (preview.trim().length < 16) {
      const { done, value } = await reader.read();
      if (done) break;
      prelude.push(value);
      preview += decoder.decode(value, { stream: true });
    }
    const previewTrim = preview.trimStart();

    const isSseBody = looksLikeSse(previewTrim);
    const isErrorStatus = upstreamStatus >= 400;

    // Non-SSE bodies (typical non-stream JSON, or an error HTML/JSON on a stream request):
    // read the rest, then either forward a successful completion or convert errors
    // into a visible assistant message. Do not treat every '{' as an error — that
    // is the normal chat.completion JSON body.
    if (!isSseBody) {
      const more = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        more.push(value);
      }
      const chunks = [...prelude, ...more];
      let total = 0;
      for (const c of chunks) total += c.byteLength;
      const raw = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        raw.set(c, off);
        off += c.byteLength;
      }
      const text = decoder.decode(raw);
      await stopPing();

      const looksHtml = previewTrim.startsWith("<!") || previewTrim.toLowerCase().startsWith("<html");
      let successJson = null;
      if (!looksHtml) {
        try { successJson = JSON.parse(text.trim()); } catch { successJson = null; }
      }
      const hasError = Boolean(successJson && successJson.error);
      const hasChoices = Boolean(successJson && Array.isArray(successJson.choices) && successJson.choices.length);
      if (isErrorStatus || looksHtml || !successJson || (hasError && !hasChoices)) {
        const msg = extractUpstreamMessage(text, upstreamStatus);
        if (isStream) await finishVisibleStreamError(msg);
        else await finishVisibleJsonError(msg);
        return;
      }
      // Successful JSON completion (or other non-error JSON): forward as-is.
      await enqueueWrite(encoder.encode(text.trim()));
      await closeSafe(writer);
      closed = true;
      return;
    }

    await stopPing();

    // Stream (or unexpected non-json body treated as SSE): rewrite error events, forward the rest.
    let sseBuf = preview;
    const emitSseBuf = async (flush) => {
      let start = 0;
      while (true) {
        const nl = sseBuf.indexOf("\n\n", start);
        if (nl < 0) break;
        const ev = sseBuf.slice(start, nl);
        start = nl + 2;
        const rewritten = rewriteSseEvent(ev, model);
        const ok = await enqueueWrite(encoder.encode(rewritten.text));
        if (!ok) return false;
        if (rewritten.kind === "error") {
          errorText = rewritten.message || errorText;
          return "error";
        }
        if (rewritten.kind === "done") return "done";
      }
      sseBuf = sseBuf.slice(start);
      if (flush && sseBuf.trim()) {
        const rewritten = rewriteSseEvent(sseBuf, model);
        sseBuf = "";
        const ok = await enqueueWrite(encoder.encode(rewritten.text));
        if (!ok) return false;
        if (rewritten.kind === "error") {
          errorText = rewritten.message || errorText;
          return "error";
        }
      }
      return true;
    };

    let evState = await emitSseBuf(false);
    if (evState === "error" || evState === "done" || evState === false) {
      if (evState === "error" || evState === "done") {
        try { await reader.cancel(); } catch { /* ignore */ }
      } else {
        try { await reader.cancel(); } catch { /* ignore */ }
      }
      await closeSafe(writer);
      closed = true;
      return;
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      evState = await emitSseBuf(false);
      if (evState === "error" || evState === "done" || evState === false) {
        try { await reader.cancel(); } catch { /* ignore */ }
        await closeSafe(writer);
        closed = true;
        return;
      }
    }
    evState = await emitSseBuf(true);
    if (evState !== "done" && evState !== "error" && isStream) {
      // Close the stream cleanly if upstream omitted [DONE].
      await enqueueWrite(encoder.encode("data: [DONE]\n\n"));
    }
    await closeSafe(writer);
    closed = true;
  } catch (err) {
    const msg = "upstream unavailable";
    errorText = msg;
    await stopPing();
    if (isStream) await finishVisibleStreamError(msg);
    else await finishVisibleJsonError(msg);
  } finally {
    logRelay({
      stream: isStream,
      model,
      upstreamStatus,
      upstreamTtfbMs,
      bytesForwarded,
      error: errorText,
    });
  }
}

async function handleRelayInner(request, env, ctx) {
  const url = new URL(request.url);
  if (request.method.toUpperCase() === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: relayCorsHeaders(request),
    });
  }
  if (!isRelayV1(url.pathname)) {
    return relayJson(request, 404, { error: { message: "not found" } });
  }
  if (!isAllowedRelayKey(bearerToken(request), env)) {
    return relayJson(request, 401, { error: { message: "unauthorized" } });
  }

  const upstream = new URL(relayUpstreamBase(env));
  upstream.pathname = url.pathname.slice("/relay".length) || "/v1";
  upstream.search = url.search;

  const method = request.method.toUpperCase();
  const rawBody = method !== "GET" && method !== "HEAD" ? await request.arrayBuffer() : null;
  const isStream = wantsRelayStream(request.headers.get("Accept"), rawBody);
  const model = modelFromBody(rawBody);
  console.log("relay", JSON.stringify({ stream: isStream, model, path: url.pathname, method }));

  const headers = new Headers();
  for (const [k, v] of request.headers) {
    const lk = k.toLowerCase();
    if (RELAY_HOP.has(lk)) continue;
    if (lk.startsWith("cf-")) continue;
    headers.set(k, v);
  }
  headers.set("Host", upstream.host);
  headers.set("Accept-Encoding", "identity");

  const init = {
    method,
    headers,
    redirect: "manual",
  };
  if (rawBody) {
    init.body = rawBody;
  }

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const work = pipeRelayWithKeepalive(writer, upstream.toString(), init, isStream, model);
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(work);
  }

  return new Response(readable, {
    status: 200,
    encodeBody: "manual",
    headers: relayCorsHeaders(request, {
      "Content-Type": isStream
        ? "text/event-stream; charset=utf-8"
        : "application/json; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "Content-Encoding": "identity",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    }),
  });
}

async function handleRelay(request, env, ctx) {
  try {
    return await handleRelayInner(request, env, ctx);
  } catch {
    return relayJson(request, 502, { error: { message: "upstream unavailable" } });
  }
}


export default {
  async fetch(request, env, ctx) {
    if (isUpgradeRequest(request)) {
      return fetch(request);
    }

    if (isRelayPath(pathnameOf(request))) {
      return handleRelay(request, env, ctx);
    }

    if (isCacheableStatic(request)) {
      return fetchStatic(request, ctx);
    }

    return fetchWithRetry(request);
  },
};
