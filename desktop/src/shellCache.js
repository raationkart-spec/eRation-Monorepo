const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const STATIC_ASSET_EXT_RE = /\.(js|css|woff2?|ttf|svg|png|jpg|jpeg|webp|ico|json)$/i;

function isCacheablePosRequest(urlStr, targetOrigin) {
  try {
    const url = new URL(urlStr);
    if (url.origin !== targetOrigin) return false;
    const p = url.pathname;
    if (p === "/admin/pos" || p.startsWith("/admin/pos/")) return true;
    if (p.startsWith("/_next/static/")) return true;
    if (p === "/favicon.ico" || p === "/manifest.webmanifest") return true;
    if (p.startsWith("/icons/") && STATIC_ASSET_EXT_RE.test(p)) return true;
    return false;
  } catch {
    return false;
  }
}

function cacheKeyForUrl(urlStr) {
  const url = new URL(urlStr);
  return crypto.createHash("sha256").update(`${url.pathname}${url.search}`).digest("hex");
}

function createShellCache(cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });

  function pathsFor(urlStr) {
    const key = cacheKeyForUrl(urlStr);
    return {
      bin: path.join(cacheDir, `${key}.bin`),
      meta: path.join(cacheDir, `${key}.json`),
    };
  }

  function has(urlStr) {
    const { bin, meta } = pathsFor(urlStr);
    return fs.existsSync(bin) && fs.existsSync(meta);
  }

  function read(urlStr) {
    const { bin, meta } = pathsFor(urlStr);
    if (!fs.existsSync(bin) || !fs.existsSync(meta)) return null;
    try {
      const parsedMeta = JSON.parse(fs.readFileSync(meta, "utf8"));
      const body = fs.readFileSync(bin);
      return {
        status: Number(parsedMeta.status) || 200,
        headers: parsedMeta.headers || {},
        body,
        cachedAt: parsedMeta.cachedAt || null,
      };
    } catch {
      return null;
    }
  }

  function write(urlStr, { status = 200, headers = {}, body }) {
    const { bin, meta } = pathsFor(urlStr);
    const tmpBin = `${bin}.tmp`;
    const tmpMeta = `${meta}.tmp`;
    const cleanHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (lower === "content-encoding" || lower === "content-length" || lower === "transfer-encoding") {
        continue;
      }
      cleanHeaders[lower] = v;
    }
    fs.writeFileSync(tmpBin, Buffer.from(body));
    fs.writeFileSync(
      tmpMeta,
      JSON.stringify({ status, headers: cleanHeaders, url: urlStr, cachedAt: new Date().toISOString() }),
      "utf8",
    );
    fs.renameSync(tmpBin, bin);
    fs.renameSync(tmpMeta, meta);
  }

  return { has, read, write, cacheDir };
}

module.exports = {
  isCacheablePosRequest,
  cacheKeyForUrl,
  createShellCache,
};
