# Menu Kedai Kopi Senja

Web menu kedai kopi yang menampilkan **3 rekomendasi menu berdasarkan cuaca**, dengan **login** yang terhubung ke database Cloudflare D1.
Data menu hanyalah contoh (dummy) di `public/index.html`.

## Monitor Penjualan (`/monitor.html`)
Aplikasi mobile-first untuk owner dan staff admin: stok gudang, penjualan harian/mingguan/bulanan, grafik, dan pelacak **balik modal**.
- **Staff admin**: catat penjualan (harga jual bisa diubah untuk diskon), catat stok masuk, impor CSV (`/template-penjualan.csv`), lihat stok dan omzet. Tidak melihat harga beli, laba, balik modal.
- **Owner**: semua fitur admin, plus kelola produk, batalkan penjualan, laba, untung per produk, balik modal, modal awal, biaya tetap bulanan, dan biaya iklan/promo.
- Hak akses dijaga di server (`src/api.js`), bukan hanya di tampilan. Data di D1 (`migrations/0002_monitor.sql`).
- Balik modal = laba kotor − iklan/promo − biaya tetap berjalan, dibanding modal awal. Perhitungan murni ada di `src/hitung.js`.
- **Migrasi 0002**: user yang sudah ada otomatis menjadi `owner`; user baru memakai peran yang Anda tentukan lewat `seed-user.mjs`.

## Struktur
- `public/index.html` – aplikasi menu (hanya bisa dibuka setelah login)
- `public/login.html` – halaman masuk
- `src/worker.js` – Cloudflare Worker: `/api/login`, `/api/logout`, `/api/me`, dan penjaga akses halaman
- `src/api.js` – API monitor penjualan (produk, stok, penjualan, impor CSV, ringkasan, iklan, pengaturan)
- `src/hitung.js` – fungsi murni: periode, balik modal, parser CSV
- `public/monitor.html` – aplikasi monitor penjualan
- `src/auth.js` – hash password (PBKDF2-SHA256) dan token sesi
- `migrations/0001_init.sql` – tabel `users`, `sessions`, `login_attempts`
- `scripts/seed-user.mjs` – membuat SQL untuk menambah user (password tidak disimpan di repo)
- `wrangler.jsonc` – konfigurasi Worker + binding D1

## Keamanan
Password disimpan sebagai hash PBKDF2 dengan salt acak. Sesi memakai token acak (yang disimpan di DB hanya hash-nya) di cookie `HttpOnly; Secure; SameSite=Lax`, berlaku 7 hari. Setelah 5 kali salah dalam 15 menit, username dikunci sementara.

## Mencoba secara lokal
```bash
npm install
npx wrangler d1 migrations apply DB --local
node scripts/seed-user.mjs <username> <password> <owner|admin> > seed.sql
npx wrangler d1 execute DB --local --file=seed.sql
npx wrangler dev
```
## Setup di Cloudflare (dilakukan manual, belum dijalankan)
```bash
# (database tes-penjualan-db sudah dibuat; migrasi dan seed di bawah tetap perlu dijalankan sekali)
npx wrangler d1 create tes-penjualan-db       # hanya untuk akun lain: salin database_id ke wrangler.jsonc
npx wrangler d1 migrations apply DB --remote
node scripts/seed-user.mjs <username> <password> <owner|admin> > seed.sql
npx wrangler d1 execute DB --remote --file=seed.sql
npx wrangler deploy
```
## Tes
```bash
npm test
```
