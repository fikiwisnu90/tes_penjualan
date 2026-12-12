// Membuat SQL untuk menambah/mengubah user. Password tidak disimpan di repo, hanya hash-nya.
// Pakai: node scripts/seed-user.mjs <username> <password> <owner|admin> > seed.sql
import { hashPassword } from "../src/auth.js";
const [username, password, role] = process.argv.slice(2);
if (!username || !password || !["owner", "admin"].includes(role)) {
  console.error("Pakai: node scripts/seed-user.mjs <username> <password> <owner|admin>"); process.exit(1);
}
const hash = await hashPassword(password);
const q = (s) => `'${s.replace(/'/g, "''")}'`;
console.log(`INSERT INTO users (username, password_hash, role) VALUES (${q(username.toLowerCase())}, ${q(hash)}, ${q(role)})
ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role;`);
