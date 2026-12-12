// Fungsi murni (tanpa database) untuk tanggal, periode, balik modal, dan CSV. Mudah diuji.
const HARI = 86400000;
const toMs = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);

export function tglValid(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && toIso(toMs(s)) === s;
}
export const tambahHari = (s, n) => toIso(toMs(s) + n * HARI);
export const selisihHari = (a, b) => Math.round((toMs(b) - toMs(a)) / HARI);
// Senin pada minggu yang memuat tanggal s.
export const senin = (s) => tambahHari(s, -((new Date(toMs(s)).getUTCDay() + 6) % 7));

export const PERIODE = ["harian", "mingguan", "bulanan"];

// Kunci periode terakhir, urut dari terlama ke terbaru, berakhir pada tanggal `sampai`.
export function daftarKunci(periode, sampai) {
  const out = [];
  if (periode === "harian") for (let i = 13; i >= 0; i--) out.push(tambahHari(sampai, -i));
  else if (periode === "mingguan") for (let i = 7; i >= 0; i--) out.push(tambahHari(senin(sampai), -7 * i));
  else {
    const [y, m] = sampai.split("-").map(Number);
    for (let i = 5; i >= 0; i--) out.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  }
  return out;
}

// Ekspresi SQL yang mengelompokkan kolom tanggal ke kunci periode yang sama dengan daftarKunci.
export const sqlKunci = (periode, kolom = "tgl") =>
  periode === "harian" ? kolom
  : periode === "mingguan" ? `date(${kolom}, '-6 days', 'weekday 1')`
  : `substr(${kolom}, 1, 7)`;

// Balik modal = laba kotor − iklan/promo − biaya tetap berjalan, dibanding modal awal.
export function balikModal({ modal, laba, iklan, biayaTetap, tglAwal, sampai }) {
  if (!modal) return { diatur: false };
  const bulan = tglAwal ? Math.max(1, selisihHari(tglAwal, sampai) / 30) : 0;
  const biayaTetapTotal = Math.round(biayaTetap * bulan);
  const bersih = laba - iklan - biayaTetapTotal;
  const sisa = Math.max(0, modal - bersih);
  const rata = bulan ? bersih / bulan : 0;
  return {
    diatur: true, modal, laba_kotor: laba, iklan, biaya_tetap_total: biayaTetapTotal, bersih, sisa,
    persen: Math.max(0, Math.min(100, (bersih / modal) * 100)),
    laju_bulanan: Math.round(rata),
    bulan_lagi: sisa === 0 ? 0 : rata > 0 ? Math.ceil(sisa / rata) : null, // null = belum bisa diperkirakan
  };
}

// Menerima YYYY-MM-DD atau DD/MM/YYYY atau DD-MM-YYYY (umum di Excel Indonesia).
export function normalTgl(s) {
  s = String(s || "").trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
  return tglValid(iso) ? iso : null;
}

// CSV sederhana: pemisah koma/titik koma/tab (dideteksi dari baris pertama), tanda kutip "..." didukung.
export function parseCsv(teks) {
  teks = String(teks).replace(/^﻿/, "");
  const baris1 = teks.split(/\r?\n/, 1)[0] || "";
  const pisah = [";", "\t", ","].map((c) => [c, baris1.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < teks.length; i++) {
    const c = teks[i];
    if (q) { if (c === '"') { if (teks[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === pisah) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && teks[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  rows.forEach((r, i) => { r.no = i + 1; }); // nomor baris asli di file (baris kosong tetap dihitung)
  const bersih = rows.filter((r) => r.some((x) => x.trim() !== ""));
  if (!bersih.length) return { error: "File kosong" };
  const kepala = bersih[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const idx = (n) => kepala.indexOf(n);
  const [iT, iP, iJ, iH] = [idx("tanggal"), idx("produk"), idx("jumlah"), idx("harga_jual")];
  if (iT < 0 || iP < 0 || iJ < 0) return { error: "Kolom wajib: tanggal, produk, jumlah (opsional: harga_jual). Pakai template dari aplikasi." };
  return {
    baris: bersih.slice(1).map((r) => ({ no: r.no, tanggal: (r[iT] || "").trim(), produk: (r[iP] || "").trim(), jumlah: (r[iJ] || "").trim(), harga_jual: iH < 0 ? "" : (r[iH] || "").trim() })),
  };
}
