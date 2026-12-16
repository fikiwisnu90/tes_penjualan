# HANDOFF: Memindahkan Monitor Penjualan ke Vercel

Dokumen ini **melengkapi** `HANDOFF.md` (keputusan produk, hak akses, invarian, peta kode). Baca `HANDOFF.md` §1, §2, §4 dulu. Dokumen ini hanya membahas **pindah hosting dari Cloudflare (Worker + D1) ke Vercel** dan pembagian kerja antara Claude Code dan Vercel.

- **Repo:** `fikiwisnu90/tes_penjualan`. Kerja di branch `claude/kind-maxwell-q9douc`; branch `main` dipakai untuk deploy. Jangan push ke `main` atau membuat PR tanpa persetujuan pengguna.
- **Bahasa:** UI, pesan error, nama tabel/kolom, komentar tetap Bahasa Indonesia.
- **Status sekarang:** aplikasi **berjalan penuh di Cloudflare** (Worker `tes-penjualan`, D1 `tes-penjualan-db`; ID database ada di `wrangler.jsonc`). Tabel sudah dibuat dan satu akun owner sudah ada. Belum ada satu baris pun kode Vercel.
- **Yang belum pasti:** apakah deploy Cloudflare sudah sukses di sisi pengguna (sebelumnya gagal; dugaan penyebab: `database_id` placeholder, sudah diperbaiki di `main`). Tanyakan sebelum menganggap Cloudflare "rusak".
- **Repo ini publik.** Jangan menulis username, password, token, atau ID akun apa pun di berkas, komentar, pesan commit, atau dokumen. Rahasia hanya boleh ada di Environment Variables Vercel atau di komputer pengguna.

## 1. Keputusan yang perlu dikonfirmasi pengguna SEBELUM mengubah kode
Ajukan dua pertanyaan ini lebih dulu (satu per satu). Jawabannya mengubah cara membangun.

1. **Cloudflare tetap dipertahankan atau ditinggalkan?**
   - *Ditinggalkan (lebih sederhana):* hapus `wrangler.jsonc`, `src/worker.js` versi Cloudflare, D1.
   - *Dipertahankan (rekomendasi bila ragu):* inti aplikasi dibuat netral platform; Cloudflare dan Vercel masing-masing punya adapter tipis. Biayanya kecil (lihat §3).
2. **Database di Vercel pakai apa?** Rekomendasi: **Turso (libSQL)**, karena memakai dialek SQLite yang sama dengan D1, sehingga **SQL tidak perlu ditulis ulang**. Alternatif: Postgres (mis. Neon lewat Vercel Marketplace). Itu berarti menulis ulang seluruh SQL (fungsi tanggal, `json_each`, `ON CONFLICT`, tipe, `AUTOINCREMENT`) dan seluruh `migrations/`; hanya pilih bila pengguna memang ingin Postgres.

Bila pengguna tidak menjawab: ambil rekomendasi (Cloudflare dipertahankan + Turso) dan tuliskan asumsi itu di awal pekerjaan.

## 2. Apa yang terikat Cloudflare (hasil pemeriksaan kode)
Permukaannya kecil. Seluruh logika bisnis (`src/api.js`, `src/hitung.js`, `src/auth.js`) memakai API web standar (`Request`/`Response`, WebCrypto) yang juga ada di Node.

| Ketergantungan | Lokasi | Padanan di Vercel |
|---|---|---|
| `env.DB` (D1): `prepare().bind().first()/all()/run()`, `batch()` | `src/worker.js` (12 pemakaian), `src/api.js` (30) | Adapter `src/db.js` di atas `@libsql/client`, bentuk antarmukanya meniru D1 |
| Properti hasil `meta.changes`, `meta.last_row_id`, `.results` | `src/api.js` baris ±75, 81, 87, 158 | Dipetakan di adapter dari `rowsAffected`, `lastInsertRowid`, `rows` |
| `env.ASSETS.fetch(req)` (berkas statis) | `src/worker.js` baris ±76, 79 | Vercel menyajikan `public/` sendiri; tidak perlu kode |
| Penjaga halaman (belum login → redirect `/login`) | `src/worker.js` | Lihat §4 |
| `wrangler.jsonc`, binding `DB`, migrasi `wrangler d1` | akar repo | Skrip migrasi sendiri (§5) |

Fitur SQL yang dipakai (semuanya didukung SQLite/libSQL): `unixepoch()`, `json_each`/`json_extract`, `date(x,'-6 days','weekday 1')`, `ON CONFLICT DO UPDATE`, `IS NOT ?`, `lower()`, `CHECK`.

## 3. Rancangan yang disarankan
1. **Pisahkan inti dari platform.** Pindahkan isi `fetch()` di `src/worker.js` (login, logout, sesi, rute API) ke `src/app.js` dengan fungsi `handle(req, env)` yang tidak memanggil `env.ASSETS`. `env` hanya perlu satu hal: `{ DB }`.
2. **Adapter Cloudflare** (`src/worker.js`, tipis): `handle(req, env)`; bila hasilnya "bukan urusan API/login", teruskan ke `env.ASSETS.fetch(req)` dan jaga halaman seperti sekarang. Perilaku Cloudflare **tidak boleh berubah**.
3. **Adapter Vercel** (`api/index.js`): membuat klien libSQL dari env var, membungkusnya dengan `src/db.js`, lalu memanggil `handle(req, { DB })`. Gunakan handler berbasis Web `Request`/`Response` untuk runtime Node.js. **Verifikasi bentuk persisnya (`export default { fetch }` atau `export async function GET/POST`) dan perilaku `request.url` setelah rewrite di dokumentasi Vercel yang terbaru**; jangan mengandalkan ingatan.
4. **`src/db.js`** (adapter D1-compatible di atas libSQL). Wajib dipertahankan:
   - `batch([...])` = **satu transaksi tulis** (`client.batch(stmts, "write")`). Invarian stok (`CHECK stok >= 0` membatalkan seluruh batch) bergantung padanya. Jangan ganti dengan beberapa `execute` terpisah.
   - `first()` mengembalikan objek biasa atau `null`; `all()` mengembalikan `{ results: [objek...] }`; `run()` mengembalikan `{ meta: { changes, last_row_id } }`.
   - Baris libSQL harus diubah menjadi objek polos (nama kolom → nilai); `api.js` membaca `row.stok`, `row.laba`, dst.
   - Parameter `null` harus lolos (dipakai `id IS NOT ?`).
   - Satu hal yang perlu dipastikan lewat tes: jumlah (`SUM`) dan bilangan bulat besar tetap bertipe `number`, bukan `bigint`.
5. **Tanpa mengubah `api.js`** selain bila adapter terbukti tidak cukup.

## 4. Berkas statis, rute, dan penjagaan halaman
- **`vercel.json`** (usulan, verifikasi sintaksnya di dokumentasi): rewrite `/login` → `/login.html`; rewrite `/api/(.*)` → fungsi di `api/`. Preset framework **Other**, output directory **`public`**, tanpa build command.
- **Perbedaan perilaku yang disengaja:** di Cloudflare, Worker menolak *semua* halaman tanpa sesi. Di Vercel, berkas di `public/` disajikan langsung, jadi **HTML-nya bisa dibuka siapa saja**. Itu aman karena: (a) `monitor.html` dan `index.html` memanggil `/api/me` dan langsung mengalihkan ke `/login` bila 401, (b) **semua data hanya lewat `/api/*` yang tetap dijaga sesi dan peran di server**, (c) HTML tidak memuat data bisnis. Catat ini di README. Bila pengguna menginginkan penjagaan halaman di server, gunakan Routing Middleware Vercel (verifikasi dukungannya untuk proyek non-Next di dokumentasi) atau sajikan HTML lewat fungsi setelah cek sesi.
- Cookie sesi (`sesi`, `HttpOnly; Secure; SameSite=Lax`) dan pemeriksaan `Origin` tetap berlaku di domain `*.vercel.app` maupun domain sendiri. Uji dari domain preview **dan** produksi.

## 5. Database dan migrasi di Turso
- Buat database Turso (lewat integrasi Vercel Marketplace bila tersedia, atau langsung di turso.tech) dan simpan **`TURSO_DATABASE_URL`** dan **`TURSO_AUTH_TOKEN`** sebagai **Environment Variables di Vercel** (Production dan Preview). **Jangan pernah** menaruh token di repo, di `vercel.json`, atau di percakapan.
- Tulis `scripts/migrasi.mjs`: membaca `migrations/*.sql` berurutan, mencatat yang sudah jalan di tabel `d1_migrations` (nama sama dengan yang dipakai wrangler, supaya konsisten), menjalankan tiap berkas dalam satu transaksi. Untuk lokal, dukung URL `file:local.db` (libSQL bisa memakai berkas SQLite lokal tanpa jaringan).
- `scripts/seed-user.mjs` tetap menghasilkan SQL; tambahkan opsi menjalankannya lewat skrip yang sama. Mewajibkan argumen peran tetap berlaku.
- **Data lama:** database D1 saat ini hanya berisi satu akun owner. Jika pengguna sudah memasukkan data sungguhan, ekspor dulu: `npx wrangler d1 export DB --remote --output=ekspor.sql`, lalu muat ke Turso. Tanyakan sebelum mengasumsikan "kosong". Berkas ekspor jangan di-commit.

## 6. Pembagian kerja: Claude Code vs Vercel
**Claude Code (di repo):** refactor `src/app.js`, tulis `src/db.js`, `api/index.js`, `vercel.json`, `scripts/migrasi.mjs`, tes (§7), perbarui `README.md`/`HANDOFF.md`, commit kecil dan push ke branch kerja.

**Pengguna (dashboard/akun):**
1. Di Vercel: *Add New → Project* → impor `fikiwisnu90/tes_penjualan` (integrasi Git; setiap push ke branch memicu deploy, branch non-produksi menjadi *Preview*).
2. Preset **Other**, output directory **`public`**, set branch produksi ke `main`.
3. Buat database Turso; isi `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` di *Settings → Environment Variables*.
4. Jalankan migrasi dan seed akun dari komputer sendiri (`node scripts/migrasi.mjs`, lalu seed). Pakai **password baru yang kuat**, jangan password contoh yang pernah dibagikan di chat.
5. Deploy ulang, lalu uji (§7).

> Sesi cloud Claude **tidak bisa** men-deploy ke Vercel atau memanggil Turso: host `vercel.com` dan `turso.io` tidak ada di daftar jaringan yang diizinkan, dan sesi tidak punya login Vercel. Pengujian di sesi cloud memakai `file:` lokal. Jangan mencoba menembus pembatasan jaringan. Bila perlu uji `vercel dev`, minta pengguna menjalankannya di komputernya.

## 7. Tes dan kriteria selesai
- `npm test` (tes unit) harus tetap lulus. Tambahkan tes adapter `src/db.js` terhadap `file:` libSQL: `first/all/run`, `meta.changes/last_row_id`, objek polos, `null`, dan **rollback batch** (satu pernyataan melanggar `CHECK`, seluruh batch dibatalkan).
- Jalankan ulang `scripts/tes-integrasi.mjs` terhadap server lokal yang memakai adapter libSQL (ubah skrip agar tidak mengasumsikan port wrangler). Harus berakhir **"SEMUA LULUS"**.
- Setelah deploy Preview oleh pengguna, cek manual: login owner dan admin; admin **tidak** melihat harga beli/laba; catat penjualan dengan diskon; impor CSV (pratinjau lalu simpan); stok tidak bisa minus; grafik harian/mingguan/bulanan; balik modal setelah mengisi modal awal.
- **Selesai bila:** Preview Vercel lolos daftar di atas **dan** Cloudflare (bila dipertahankan) masih lolos tes integrasi yang sama.

## 8. Jebakan yang perlu diingat
1. Zona waktu: fungsi Vercel berjalan di UTC. Logika `sampai` (tanggal dari klien) di `api.js` sudah menanganinya; jangan menambah `new Date()` lokal di sisi server.
2. Batas waktu dan memori fungsi Vercel berbeda dengan Worker; PBKDF2 100.000 iterasi (`src/auth.js`) cukup ringan, jangan diturunkan.
3. Cold start + koneksi database: buat klien libSQL **di luar** handler (modul-level) agar dipakai ulang, tetapi jangan menyimpan data per-permintaan di variabel modul.
4. Jangan commit `.env*`, `local.db`, `seed.sql`, `ekspor.sql`, `.vercel/` (tambahkan ke `.gitignore`).
5. `wrangler.jsonc` memuat `database_id` D1 (bukan rahasia, tetapi jangan dihapus bila Cloudflare dipertahankan).
6. Jangan menjalankan perintah ke akun pengguna (`--remote`, deploy, membuat/menghapus database) tanpa persetujuan eksplisit.

## 9. Urutan kerja yang disarankan
1. Konfirmasi dua keputusan di §1.
2. Refactor ke `src/app.js` + adapter Cloudflare, jalankan `npm test` dan `tes-integrasi` (Cloudflare tidak boleh berubah perilaku).
3. Tulis `src/db.js` + tesnya.
4. Tulis `api/index.js`, `vercel.json`, `scripts/migrasi.mjs`; uji lokal dengan `file:`.
5. Commit ke branch kerja, minta pengguna menyiapkan Vercel dan Turso (§6), uji Preview, lalu **tanya** sebelum menggabungkan ke `main`.
