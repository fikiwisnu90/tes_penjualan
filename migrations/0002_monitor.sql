-- Peran pemakai. User yang sudah ada (sebelum migrasi ini) dijadikan owner; user baru default 'admin'.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin'));
UPDATE users SET role = 'owner';

CREATE TABLE produk (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama TEXT NOT NULL,
  harga_beli INTEGER NOT NULL CHECK (harga_beli >= 0),
  harga_jual INTEGER NOT NULL CHECK (harga_jual >= 0),
  stok INTEGER NOT NULL DEFAULT 0 CHECK (stok >= 0),   -- tidak boleh minus (menjaga stok saat penjualan bersamaan)
  batas_min INTEGER NOT NULL DEFAULT 5 CHECK (batas_min >= 0),
  aktif INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

-- Harga beli & jual disalin ke tiap baris penjualan agar perubahan harga tidak merusak data lama.
CREATE TABLE penjualan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tgl TEXT NOT NULL,                       -- YYYY-MM-DD
  produk_id INTEGER NOT NULL REFERENCES produk(id),
  nama TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  harga_beli INTEGER NOT NULL,
  harga_jual INTEGER NOT NULL CHECK (harga_jual >= 0),  -- harga sebenarnya setelah diskon
  dibuat_oleh INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_penjualan_tgl ON penjualan (tgl);

CREATE TABLE stok_masuk (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produk_id INTEGER NOT NULL REFERENCES produk(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  tgl TEXT NOT NULL,
  dibuat_oleh INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE iklan_promo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tgl TEXT NOT NULL,
  keterangan TEXT NOT NULL,
  jumlah INTEGER NOT NULL CHECK (jumlah > 0),
  dibuat_oleh INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_iklan_tgl ON iklan_promo (tgl);

CREATE TABLE pengaturan (
  kunci TEXT PRIMARY KEY,                  -- modal_awal, biaya_tetap
  nilai INTEGER NOT NULL
);
