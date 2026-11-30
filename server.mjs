import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isIP } from "node:net";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { bookingDocuments, retentionDays } from "./legal.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4381);
const localOrigin = "http://127.0.0.1:" + port;
const configured = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN) : null;
if (configured && (configured.protocol !== "https:" || configured.href !== configured.origin + "/")) {
  throw new Error("PUBLIC_ORIGIN must be the HTTPS origin of the site, without a path or credentials.");
}
const origin = configured?.origin || localOrigin;
const basePath = process.env.BASE_PATH || "";
if (basePath && !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(basePath)) {
  throw new Error("BASE_PATH must contain slash-prefixed path segments.");
}
const publicBase = origin + basePath + "/";
const acceptedOrigins = configured ? [origin] : [origin, "http://localhost:" + port];
const acceptedHosts = new Set(acceptedOrigins.map(value => new URL(value).host));
const dataDir = process.env.SCHOOL_DATA_DIR || (process.platform === "win32"
  ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "InteractiveSchool")
  : join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "interactive-school"));
const dbFile = join(dataDir, "bookings.sqlite3");
const documents = bookingDocuments(process.env.SCHOOL_OPERATOR_FILE);
const goals = new Set(["", "Работа и собеседования", "Переезд", "Путешествия", "Для себя"]);
const levels = new Set(["", "С нуля", "Базовый", "Средний", "Выше среднего"]);
const plans = new Set(["", "Мини-группа", "Индивидуально", "Разговорный клуб"]);
const mime = {".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8",
  ".webp":"image/webp", ".png":"image/png", ".woff2":"font/woff2", ".mp3":"audio/mpeg"};

let db;
function database() {
  if (db) return db;
  mkdirSync(dataDir, {recursive:true, mode:0o700});
  process.umask(0o077);
  const connection = new DatabaseSync(dbFile);
  try {
    connection.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS bookings (request_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL, contact TEXT NOT NULL, goal TEXT NOT NULL, level TEXT NOT NULL, plan TEXT NOT NULL)");
    connection.exec(`PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS consent_texts (version TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS booking_consents (
        request_id TEXT PRIMARY KEY REFERENCES bookings(request_id) ON DELETE CASCADE,
        accepted_at TEXT NOT NULL, version TEXT NOT NULL REFERENCES consent_texts(version)
      );`);
    db = connection;
    return db;
  } catch (error) {
    connection.close();
    throw error;
  }
}

function purgeExpired() {
  if (!existsSync(dbFile)) return;
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  database().prepare("DELETE FROM bookings WHERE request_id IN (SELECT request_id FROM booking_consents WHERE accepted_at <= ?)").run(cutoff);
}

// Administrative operations require local access to the data directory.
const command = process.argv[2];
if (command === "--bookings" || command === "--close-booking") {
  if (!existsSync(dbFile)) { console.log("[]"); process.exit(0); }
  purgeExpired();
  if (command === "--bookings") {
    console.log(JSON.stringify(database().prepare(`SELECT b.*, c.accepted_at, c.version FROM bookings b
      LEFT JOIN booking_consents c USING(request_id) ORDER BY b.created_at DESC`).all(), null, 2));
  } else {
    const id = process.argv[3];
    if (!id) throw new Error("Укажите номер заявки");
    const result = database().prepare("DELETE FROM bookings WHERE request_id = ?").run(id);
    console.log(result.changes ? "Заявка удалена." : "Заявка не найдена.");
  }
  db.close();
  process.exit(0);
}

const assets = new Map();
for (const name of readdirSync(join(root, "public/assets"))) {
  if (!mime[extname(name)]) continue;
  const body = readFileSync(join(root, "public/assets", name));
  const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
  assets.set("/assets/" + name, {body, etag, type:mime[extname(name)]});
}
const siteMeta = configured ? '<link rel="canonical" href="' + publicBase + '"><meta property="og:url" content="' + publicBase + '"><meta property="og:image" content="' + publicBase + 'assets/share.png">' : "";
const live = documents.live;
const template = {
  siteMeta, footer:documents.footer, version:documents.version,
  cssVersion:assets.get("/assets/school.css").etag.slice(1,-1),
  jsVersion:assets.get("/assets/school.js").etag.slice(1,-1),
  schemaType:live ? "EducationalOrganization" : "WebSite",
  demoPrefix:live ? "" : "Демонстрационный лендинг. ",
  badge:live ? '<p class="badge">Онлайн · 1 на 1 и мини-группы</p>' : "",
  formAttributes:live ? 'action="api/bookings" method="post"' : 'data-demo method="dialog"',
  bookingIntro:live
    ? "Оставьте телефон. Методист позвонит, чтобы подобрать время для 40-минутного занятия. Оплачивать урок при записи не нужно."
    : "На пробном уроке вы познакомитесь с преподавателем и попробуете разговорные задания. В этой демонстрации можно пройти запись с учебными данными.",
  modeNotice:live ? "" : '<p class="mode-note">Введите тестовый номер телефона. Форма проверит данные в вашем браузере.</p><noscript>Для проверки формы включите JavaScript.</noscript>',
  submitLabel:live ? "Записаться на пробный урок" : "Проверить форму записи"
};
const home = readFileSync(join(root, "public/index.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!Object.hasOwn(template, key)) throw new Error("Неизвестное поле страницы: " + key);
  return template[key];
});
const jsonLd = home.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1];
const jsonHash = createHash("sha256").update(jsonLd).digest("base64");
const csp = "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; media-src 'self'; style-src 'self'; script-src 'self' 'sha256-" + jsonHash + "'";
const robots = configured
  ? "User-agent: *\nAllow: /\nDisallow: " + basePath + "/api/\nSitemap: " + publicBase + "sitemap.xml\n"
  : "User-agent: *\nDisallow: /\n";
const sitemap = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + publicBase + '</loc></url></urlset>';
const maxBody = 4096;

// Fixed-size, expiring counters bound memory even if many distinct addresses arrive.
const buckets = new Map();
const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of buckets) if (value.end <= now) buckets.delete(key);
}, 60000).unref();
function allow(key, limit, duration) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.end) {
    if (!bucket && buckets.size >= 16000) return false;
    bucket = {count:0, end:now + duration};
    buckets.set(key, bucket);
  }
  if (bucket.count >= limit) return false;
  bucket.count++;
  return true;
}

function reply(req, res, status, body = "", type = "text/plain; charset=utf-8") {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  const length = Buffer.byteLength(body);
  if (status !== 304) res.setHeader("Content-Length", length);
  res.end(req.method === "HEAD" || status === 304 ? undefined : body);
}
function message(req, res, code, text) {
  reply(req, res, code, JSON.stringify({message:text}), "application/json; charset=utf-8");
}
function throttled(req, res, seconds) {
  res.setHeader("Retry-After", seconds);
  message(req, res, 429, "Слишком много обращений. Попробуйте позже.");
}
function valid(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  if (["name", "contact", "goal", "level", "plan"].some(key => typeof data[key] !== "string")) return false;
  if (data.name && (!/^[\p{L}\p{M} .’'-]{1,80}$/u.test(data.name.trim()) || !/\p{L}/u.test(data.name))) return false;
  const contact = data.contact.trim();
  if (contact.length > 30 || !/^\+?\d{7,15}$/.test(contact.replace(/[\s()-]/g, ""))) return false;
  return goals.has(data.goal) && levels.has(data.level) && plans.has(data.plan) && (data.requestId === undefined || (typeof data.requestId === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.requestId)));
}
function booking(req, res, ip) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return message(req, res, 405, "Используйте форму записи."); }
  if (!acceptedOrigins.includes(req.headers.origin) || req.headers["sec-fetch-site"] === "cross-site") return message(req, res, 403, "Откройте форму на сайте школы.");
  if (!documents.live) return message(req, res, 503, "На демонстрационной странице запись закрыта.");
  if (!allow("form-all", 60, 60000) || !allow("form-" + ip, 5, 600000)) return throttled(req, res, 600);
  const type = (req.headers["content-type"] || "").split(";")[0].trim();
  const nativeForm = type === "application/x-www-form-urlencoded";
  if (!nativeForm && type !== "application/json") return message(req, res, 415, "Неподдерживаемый формат заявки.");
  if (Number(req.headers["content-length"]) > maxBody) return message(req, res, 413, "Заявка слишком большая.");
  let bytes = 0;
  const chunks = [];
  req.on("data", chunk => {
    bytes += chunk.length;
    if (bytes <= maxBody) chunks.push(chunk);
    else if (!res.writableEnded) { res.setHeader("Connection", "close"); message(req, res, 413, "Заявка слишком большая."); }
  });
  req.on("error", () => { if (!res.writableEnded && !res.destroyed) res.destroy(); });
  req.on("end", () => {
    if (res.writableEnded) return;
    let data;
    const body = Buffer.concat(chunks).toString("utf8");
    try { data = nativeForm ? Object.fromEntries(new URLSearchParams(body)) : JSON.parse(body); }
    catch { return message(req, res, 400, "Проверьте данные заявки."); }
    if (data?.consent !== "yes" || data?.consentVersion !== documents.version)
      return message(req, res, 422, "Для записи откройте актуальный текст согласия и отметьте согласие в форме. Если страница давно открыта, обновите её.");
    data = {name:"", goal:"", level:"", plan:"", ...data};
    if (!valid(data)) return message(req, res, 422, "Проверьте номер телефона и выбранные параметры занятия.");
    try {
      const connection = database();
      const id = data.requestId || randomUUID();
      const now = new Date().toISOString();
      connection.exec("BEGIN IMMEDIATE");
      try {
        const saved = connection.prepare("INSERT INTO bookings (request_id,created_at,name,contact,goal,level,plan) VALUES (?,?,?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING")
          .run(id, now, data.name.trim(), data.contact.trim(), data.goal, data.level, data.plan);
        if (saved.changes) {
          connection.prepare("INSERT OR IGNORE INTO consent_texts VALUES (?,?)").run(documents.version, documents.consentBody);
          connection.prepare("INSERT INTO booking_consents VALUES (?,?,?)").run(id, now, documents.version);
        } else {
          const prior = connection.prepare(`SELECT 1 FROM bookings JOIN booking_consents USING(request_id)
            WHERE request_id=? AND contact=? AND name=? AND goal=? AND level=? AND plan=? AND version=?`)
            .get(id, data.contact.trim(), data.name.trim(), data.goal, data.level, data.plan, documents.version);
          if (!prior) {
            connection.exec("ROLLBACK");
            return message(req, res, 409, "Эту заявку уже изменили. Обновите страницу и повторите запись.");
          }
        }
        connection.exec("COMMIT");
      } catch (error) { connection.exec("ROLLBACK"); throw error; }
    } catch { return message(req, res, 503, "Пока не удалось сохранить заявку. Попробуйте позже."); }
    if (nativeForm) { res.writeHead(303, {Location:basePath + "/thanks"}); return res.end(); }
    message(req, res, 201, "Заявка принята.");
  });
}

const server = http.createServer({maxHeaderSize:8192, headersTimeout:10000, requestTimeout:15000,
  connectionsCheckingInterval:2000, keepAliveTimeout:5000}, (req, res) => {
  res.setHeader("Content-Security-Policy", csp);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  if (!configured) res.setHeader("X-Robots-Tag", "noindex, nofollow");
  else res.setHeader("Strict-Transport-Security", "max-age=31536000");
  if (!acceptedHosts.has(req.headers.host)) return reply(req, res, 421, "Unknown host");
  const client = req.socket.remoteAddress;
  const forwarded = req.headers["x-real-ip"];
  const ip = configured && process.env.TRUST_LOCAL_PROXY === "1" && client === "127.0.0.1"
    && typeof forwarded === "string" && isIP(forwarded) ? forwarded : client;
  if (!allow("all", 6000, 60000) || !allow("ip-" + ip, 240, 60000)) return throttled(req, res, 60);
  const path = req.url.split("?")[0];
  if (path === "/api/bookings") return booking(req, res, ip);
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return reply(req, res, 405); }
  if (path === "/") return reply(req, res, 200, home, "text/html; charset=utf-8");
  if (path === "/consent" || path === "/privacy") return reply(req, res, 200,
    path === "/consent" ? documents.consent : documents.policy, "text/html; charset=utf-8");
  if (path === "/index.html") { res.writeHead(308, {Location:basePath + "/"}); return res.end(); }
  if (path === "/robots.txt") return reply(req, res, 200, robots);
  if (path === "/sitemap.xml" && configured) return reply(req, res, 200, sitemap, "application/xml; charset=utf-8");
  if (path === "/thanks") {
    res.setHeader("X-Robots-Tag", "noindex");
    return reply(req, res, 200, '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Заявка принята — Interactive.School</title><link rel="stylesheet" href="assets/school.css"><main class="wrap section"><h1>Заявка принята</h1><p>Спасибо! Мы свяжемся с вами по указанному контакту.</p><a class="btn dark" href="./">Вернуться на сайт</a></main></html>', "text/html; charset=utf-8");
  }
  const asset = assets.get(path);
  if (!asset) return reply(req, res, 404, "Страница не найдена");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("ETag", asset.etag);
  if (req.headers["if-none-match"] === asset.etag) return reply(req, res, 304, "", asset.type);
  if (asset.type === "audio/mpeg") {
    res.setHeader("Accept-Ranges", "bytes");
    if (req.headers.range && (!req.headers["if-range"] || req.headers["if-range"] === asset.etag)) {
      const size = asset.body.length;
      const parts = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      const start = parts?.[1] ? Number(parts[1]) : Math.max(0, size - Number(parts?.[2]));
      const end = parts?.[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
      if (!parts || (!parts[1] && !parts[2]) || !Number.isSafeInteger(start) || start > end) {
        res.setHeader("Content-Range", "bytes */" + size);
        return reply(req, res, 416);
      }
      res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
      return reply(req, res, 206, asset.body.subarray(start, end + 1), asset.type);
    }
  }
  return reply(req, res, 200, asset.body, asset.type);
});

server.maxConnections = 256;
const expiry = live ? setInterval(purgeExpired, 60000).unref() : null;
if (live) purgeExpired();
server.maxRequestsPerSocket = 100;
server.setTimeout(20000, socket => socket.destroy());
server.listen(port, "127.0.0.1", () => console.log("Interactive.School: " + origin));
function shutdown() { clearInterval(expiry); clearInterval(cleanup); server.close(() => { db?.close(); }); }
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
