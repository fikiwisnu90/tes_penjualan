# HANDOFF: Monitor Penjualan

Dokumen serah-terima untuk melanjutkan pekerjaan di Claude Code. Baca seluruhnya sebelum mengubah kode.

- **Repo:** `fikiwisnu90/tes_penjualan`, branch kerja `claude/kind-maxwell-q9douc` (belum ada pull request, jangan buat kecuali diminta). Proyek ini berasal dari repo `menu-cuaca`; halaman menu kedai kopi (`public/index.html`) dan `untung.html` ikut terbawa dan boleh dibuang.
- **Bahasa:** UI, pesan error, nama tabel/kolom, dan komentar memakai Bahasa Indonesia. Pertahankan.
- **Stack:** Cloudflare Worker + D1 (SQLite) + aset statis di `public/`. Tanpa framework, tanpa build step, JS murni (ES modules). Satu-satunya dev dependency: `wrangler`.

## 1. Tujuan produk
Pemilik usaha (reseller, produk sedikit, penjualan lewat WhatsApp/medsos/langsung) merasa **"jualan laku tapi sulit balik modal"**. Aplikasi memantau stok, penjualan harian/mingguan/bulanan, grafik, dan yang utama: **progres balik modal**.

Pemakai (keduanya lewat **HP**, perangkat berbeda, data harus sinkron):
| | Staff Admin | Owner |
|---|---|---|
| Catat penjualan, stok masuk, impor CSV | ✅ | ✅ |
| Lihat stok, omzet, unit, grafik | ✅ | ✅ |
| Ubah/hapus produk, batalkan penjualan | ❌ | ✅ |
| Lihat harga beli, laba, balik modal, untung per produk | ❌ | ✅ |
| Modal awal, biaya tetap bulanan, iklan/promo | ❌ | ✅ |

## 2. Keputusan yang SUDAH final (jangan ditanyakan ulang)
- Pembayaran selalu lunas di awal: **tanpa piutang/DP**.
- Harga beli **satu per produk** (relatif tetap), tanpa modal rata-rata atau pelacakan kulakan.
- Tanpa biaya marketplace, ongkir, kolom kanal, barang rusak/retur, resep/bahan baku, multi-toko.
- **Diskon dicatat per penjualan** (harga jual aktual diubah), bukan sebagai pengeluaran.
- **Iklan/promo** = pengeluaran terpisah bertanggal (owner saja). **Biaya tetap** = satu angka per bulan.
- Impor CSV: pakai template aplikasi (`tanggal, produk, jumlah, harga_jual` opsional), pratinjau dulu, semua-atau-tidak-sama-sekali.
- Rumus balik modal: `bersih = laba_kotor − iklan − biaya_tetap × bulan_berjalan`; `persen = bersih / modal_awal`; `bulan_lagi = ceil(sisa / (bersih / bulan_berjalan))`. `bulan_berjalan = max(1, hari sejak penjualan pertama / 30)`. Pembelian stok **tidak** dihitung sebagai pengeluaran (itu sudah modal awal).

## 3. Peta kode
| Berkas | Isi |
|---|---|
| `src/worker.js` | Entry Worker: login/logout, sesi, penjaga halaman. Meneruskan `/api/*` ke `api()` dengan objek sesi `{id, username, role}`. |
| `src/api.js` | Semua endpoint monitor + validasi + cek peran. Kelas `Gagal(status, pesan)` untuk error terduga. |
| `src/hitung.js` | **Fungsi murni** (tanpa DB): tanggal, `daftarKunci`, `sqlKunci`, `balikModal`, `normalTgl`, `parseCsv`. |
| `src/auth.js` | PBKDF2 + token sesi (sudah ada sebelumnya, jangan diubah tanpa alasan). |
| `migrations/0002_monitor.sql` | Kolom `users.role`, tabel `produk`, `penjualan`, `stok_masuk`, `iklan_promo`, `pengaturan`. |
| `public/monitor.html` | Seluruh UI (satu berkas, JS inline, mobile-first, 4 tab). |
| `public/template-penjualan.csv` | Template impor. |
| `scripts/seed-user.mjs` | `node scripts/seed-user.mjs <user> <pass> <owner\|admin>` → SQL. |
| `scripts/tes-integrasi.mjs` | Uji API terhadap `wrangler dev` lokal (lihat §5). |
| `test/*.test.js` | Tes unit (`npm test`). |
| `public/index.html`, `login.html` | Menu kedai kopi + login lama. `index.html` punya tautan ke monitor. |
| `public/untung.html` | Kalkulator laba sederhana (prototipe awal, berdiri sendiri). |

### Endpoint (semua butuh sesi; `O` = khusus owner)
`GET /api/me` · `GET /api/produk` · `POST /api/produk` **O** · `PUT|DELETE /api/produk/:id` **O** (DELETE = nonaktifkan) · `POST /api/stok-masuk` · `GET|POST /api/penjualan` · `DELETE /api/penjualan/:id` **O** · `POST /api/penjualan/impor[?simpan=1]` (`text/csv`) · `GET /api/ringkasan?sampai=YYYY-MM-DD&periode=harian|mingguan|bulanan` · `GET|POST /api/iklan` **O**, `DELETE /api/iklan/:id` **O** · `GET|PUT /api/pengaturan` **O**.

## 4. Hal penting yang gampang terlewat (invarian)
1. **Peran dijaga di server.** Respons admin harus **tidak memuat** `harga_beli`, `laba`, `iklan`, `balik_modal`, `per_produk`. Jika menambah field, putuskan apakah sensitif lalu hapus untuk admin (`kosongkan()` di `api.js`). Tes integrasi memeriksa ini.
2. **Stok tidak boleh minus** dijamin `CHECK (stok >= 0)` di tabel `produk`. Penjualan = `batch([UPDATE stok−, INSERT])`; kalau kalah balapan, batch gagal dan **seluruhnya di-rollback**. Jangan ganti dengan baca-lalu-tulis terpisah.
3. **Snapshot harga:** `penjualan.harga_beli` dan `harga_jual` disalin saat transaksi. Laba lama tidak boleh berubah saat harga produk diubah.
4. **Produk tidak dihapus**, hanya `aktif = 0`, karena `penjualan.produk_id` mereferensikannya. Nama produk harus unik (tanpa beda huruf besar/kecil) di antara yang aktif, dipakai untuk mencocokkan CSV.
5. **Impor CSV** memakai satu `INSERT ... SELECT ... FROM json_each(?)` (batas parameter D1) dan satu `UPDATE` stok per produk. Nomor baris di pesan error = nomor baris asli di file (termasuk baris kosong).
6. **Zona waktu:** klien mengirim `sampai` (tanggal lokal HP). Server hanya menerima selisih ≤ 2 hari dari tanggal UTC server, selain itu memakai tanggal server. Tanggal transaksi dibatasi maksimal besok (UTC) agar WIB tidak ditolak.
7. **CSRF:** permintaan non-GET ditolak jika header `Origin` berbeda host; body JSON wajib `application/json`, impor wajib `text/csv`.
8. **Migrasi 0002 menjadikan semua user yang sudah ada `owner`**; user baru default `admin`. `seed-user.mjs` sengaja **mewajibkan** argumen peran.
9. Semua HTML dari data dibuat lewat `esc()` di `monitor.html`. Pertahankan saat menambah tampilan.
10. `monitor.html` di-render ulang penuh tiap aksi (`tampil()`); posisi scroll disimpan manual. Tidak ada state yang disimpan di browser (tanpa localStorage).

## 5. Menjalankan dan menguji
```bash
npm install
npm test                                  # 7 tes unit (hitung.js + auth.js)

# Uji integrasi (database lokal baru):
rm -rf .wrangler
npx wrangler d1 migrations apply DB --local
node scripts/seed-user.mjs bos rahasia123 owner > seed.sql
node scripts/seed-user.mjs kasir rahasia456 admin >> seed.sql
npx wrangler d1 execute DB --local --file=seed.sql && rm seed.sql
npx wrangler dev --port 8799              # biarkan jalan
node scripts/tes-integrasi.mjs            # terminal lain; harus berakhir "SEMUA LULUS"
```
- Buka `http://localhost:8799/` → login `bos`/`rahasia123` (owner) atau `kasir`/`rahasia456` (admin) → `/monitor.html`. Cookie bertanda `Secure` tetap jalan di `localhost`.
- Lingkungan cloud Claude: jaringan dibatasi; `wrangler` mencoba menghubungi `workers.cloudflare.com`/`sparrow.cloudflare.com` dan ditolak proxy. **Itu tidak menghalangi mode `--local`**; abaikan. Chromium + Playwright sudah terpasang (`require('playwright')`), gunakan viewport ponsel (390×780) untuk memeriksa UI.
- Hentikan `wrangler dev` yang Anda mulai sendiri setelah selesai. `seed.sql` dan `.wrangler/` sudah di `.gitignore`.
- Skrip integrasi **tidak** ikut `npm test` (butuh server hidup + DB bersih). Mengubahnya menjadi tes otomatis (mis. memakai `unstable_dev`/Miniflare) adalah pekerjaan lanjutan yang masuk akal.

## 6. Status
**Selesai dan teruji lokal:** semua fitur di §1, 7 tes unit lulus, tes integrasi lulus (hak akses, stok, diskon, impor CSV, iklan, pengaturan, ringkasan, pembatalan, CSRF), alur klik UI di tampilan HP tanpa error konsol.

**BELUM dilakukan:**
- Deploy ke Cloudflare. Pemilik repo menjalankannya manual: `npx wrangler d1 migrations apply DB --remote`, seed akun owner dan admin dengan `seed-user.mjs`, lalu `npx wrangler deploy`. **Jangan** menjalankan perintah `--remote` atau deploy tanpa persetujuan eksplisit pengguna.
- Uji di perangkat dan data nyata; belum ada umpan balik pemakai.
- Belum ada pull request.

## 7. Pekerjaan lanjutan yang disarankan (urut prioritas, semua perlu persetujuan pengguna sebelum mengubah cakupan)
1. **Ringkas daftar periode harian** di Ringkasan: 14 baris sering banyak yang "0 unit". Opsi: sembunyikan hari kosong atau tampilkan hanya grafik + 7 hari terakhir.
2. **Tes otomatis API** tanpa server manual (Miniflare/`unstable_dev`) dan masukkan ke `npm test`.
3. **Kelola akun dari aplikasi:** saat ini akun hanya dibuat lewat skrip. Tambah halaman owner untuk membuat/mengganti password admin (hash lewat `hashPassword` di `src/auth.js`; wajib validasi panjang password).
4. **Ekspor** laporan ke CSV (omzet, laba per periode) untuk owner.
5. **Pembulatan/format:** input uang belum memakai pemisah ribuan; pertimbangkan.
6. **Edit penjualan** (saat ini hanya batalkan lalu catat ulang).
7. Pertimbangkan PWA (manifest + ikon) agar bisa dipasang di layar utama HP.

## 8. Aturan kerja untuk sesi berikutnya
- Commit kecil dengan pesan Bahasa Indonesia; push ke `claude/kind-maxwell-q9douc`; jangan push ke branch lain atau buat PR tanpa diminta.
- Jalankan `npm test` **dan** `scripts/tes-integrasi.mjs` sebelum commit yang menyentuh `src/`, `migrations/`, atau `monitor.html`.
- Migrasi baru = berkas baru `migrations/0003_*.sql`. Jangan mengedit `0001`/`0002` (sudah/akan diterapkan di database nyata).
- Jangan mengirim data pribadi atau rahasia (password, token, `database_id` lain) ke layanan luar atau ke dalam repo.
