import { verifyPassword, randomToken, sha256 } from "./auth.js";
import { api } from "./api.js";

const SESSION_DAYS = 7;
const MAX_GAGAL = 5;          // percobaan gagal per username
const JENDELA_MENIT = 15;     // dalam jendela waktu ini
// Hash palsu agar waktu respons sama untuk username yang tidak ada.
const DUMMY = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

const getCookie = (req, name) =>
  (req.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === name)?.[1];

const cookie = (value, maxAge) =>
  `sesi=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

async function sesiAktif(req, env) {
  const token = getCookie(req, "sesi");
  if (!token) return null;
  return env.DB.prepare(
    "SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
  ).bind(await sha256(token), Date.now()).first();
}

async function login(req, env) {
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "Format tidak valid" }, 415);
  let body;
  try { body = await req.json(); } catch { return json({ error: "Format tidak valid" }, 400); }
  const username = String(body.username || "").trim().toLowerCase().slice(0, 64);
  const password = String(body.password || "").slice(0, 200);
  if (!username || !password) return json({ error: "Username dan password wajib diisi" }, 400);

  const batas = Date.now() - JENDELA_MENIT * 60000;
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE username = ? AND ts > ?").bind(username, batas).first();
  if (n >= MAX_GAGAL) return json({ error: `Terlalu banyak percobaan. Coba lagi dalam ${JENDELA_MENIT} menit.` }, 429);

  const user = await env.DB.prepare("SELECT id, password_hash FROM users WHERE username = ?").bind(username).first();
  const ok = await verifyPassword(password, user ? user.password_hash : DUMMY);
  if (!user || !ok) {
    await env.DB.prepare("INSERT INTO login_attempts (username, ts) VALUES (?, ?)").bind(username, Date.now()).run();
    return json({ error: "Username atau password salah" }, 401);
  }

  const token = randomToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_attempts WHERE username = ? OR ts < ?").bind(username, batas),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), user.id, now + SESSION_DAYS * 86400000),
  ]);
  return json({ ok: true }, 200, { "set-cookie": cookie(token, SESSION_DAYS * 86400) });
}

async function logout(req, env) {
  const token = getCookie(req, "sesi");
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);

    if (pathname === "/api/login" && req.method === "POST") return login(req, env);
    if (pathname === "/api/logout" && req.method === "POST") return logout(req, env);

    const sesi = await sesiAktif(req, env);
    if (pathname === "/api/me") return sesi ? json({ username: sesi.username, role: sesi.role }) : json({ error: "Belum login" }, 401);
    if (pathname.startsWith("/api/")) return sesi ? api(req, env, sesi, new URL(req.url)) : json({ error: "Belum login" }, 401);

    if (pathname === "/login" || pathname === "/login.html") {
      if (sesi) return Response.redirect(new URL("/", req.url), 302); // sudah login
      return env.ASSETS.fetch(req);
    }
    if (!sesi) return Response.redirect(new URL("/login", req.url), 302);
    return env.ASSETS.fetch(req);
  },
};
