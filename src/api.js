import { tglValid, tambahHari, senin, selisihHari, daftarKunci, sqlKunci, PERIODE, balikModal, normalTgl, parseCsv } from "./hitung.js";

class Gagal extends Error { constructor(status, pesan) { super(pesan); this.status = status; } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// Bilangan bulat dalam rentang [min, max]; menerima angka atau string digit. Selain itu null.
const int = (v, min, max) => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const MAKS_UANG = 1e12, MAKS_HARGA = 1e9, MAKS_QTY = 100000, MAKS_BARIS_IMPOR = 500;

async function bodyJson(req) {
  if (!(req.headers.get("content-type") || "").includes("application/json")) throw new Gagal(415, "Format tidak valid");
  const teks = await req.text();
  if (teks.length > 20000) throw new Gagal(413, "Data terlalu besar");
  try { const b = JSON.parse(teks); if (b && typeof b === "object") return b; } catch {}
  throw new Gagal(400, "Format tidak valid");
}
const teksPendek = (v, maks, nama) => {
  const s = String(v ?? "").trim();
  if (!s || s.length > maks) throw new Gagal(400, `${nama} wajib diisi (maksimal ${maks} huruf)`);
  return s;
};
const wajibInt = (v, min, max, nama) => {
  const n = int(v, min, max);
  if (n === null) throw new Gagal(400, `${nama} tidak valid`);
  return n;
};
const hariIniUtc = () => new Date().toISOString().slice(0, 10);
// Tanggal transaksi: valid, tidak lebih dari besok (UTC) agar zona waktu WIB tetap bisa.
function tglTransaksi(v) {
  if (!tglValid(v) || v < "2000-01-01" || v > tambahHari(hariIniUtc(), 1)) throw new Gagal(400, "Tanggal tidak valid");
  return v;
}
// Tanggal "hari ini" dari klien (zona waktu pemakai); dibatasi agar tidak jauh dari tanggal server.
function sampaiDari(url) {
  const s = url.searchParams.get("sampai");
  const h = hariIniUtc();
  return tglValid(s) && Math.abs(selisihHari(h, s)) <= 2 ? s : h;
}
const kosongkan = (o, ...kunci) => { for (const k of kunci) delete o[k]; return o; };

export async function api(req, env, user, url) {
  try {
    return await rute(req, env, user, url);
  } catch (e) {
    if (e instanceof Gagal) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Terjadi kesalahan di server" }, 500);
  }
}

async function rute(req, env, user, url) {
  const DB = env.DB, metode = req.method, path = url.pathname, owner = user.role === "owner";
  const wajibOwner = () => { if (!owner) throw new Gagal(403, "Hanya untuk owner"); };

  // Perlindungan CSRF tambahan: permintaan yang mengubah data harus berasal dari situs yang sama.
  if (metode !== "GET") {
    const asal = req.headers.get("origin");
    if (asal && new URL(asal).host !== url.host) throw new Gagal(403, "Asal permintaan tidak diizinkan");
  }
  const id = (path.match(/^\/api\/[a-z-]+\/(\d+)$/) || [])[1];
  const tipe = path.replace(/\/\d+$/, "");

  // ---------- Produk & stok ----------
  if (tipe === "/api/produk" && metode === "GET" && !id) {
    const { results } = await DB.prepare("SELECT id, nama, harga_beli, harga_jual, stok, batas_min FROM produk WHERE aktif = 1 ORDER BY nama").all();
    return json(owner ? results : results.map((p) => kosongkan(p, "harga_beli")));
  }
  if (path === "/api/produk" && metode === "POST") {
    wajibOwner();
    const b = await bodyJson(req), v = await dataProduk(b, DB, null);
    const r = await DB.prepare("INSERT INTO produk (nama, harga_beli, harga_jual, stok, batas_min) VALUES (?, ?, ?, ?, ?)").bind(v.nama, v.beli, v.jual, v.stok, v.min).run();
    return json({ ok: true, id: r.meta.last_row_id }, 201);
  }
  if (tipe === "/api/produk" && id && metode === "PUT") {
    wajibOwner();
    const b = await bodyJson(req), v = await dataProduk(b, DB, Number(id));
    const r = await DB.prepare("UPDATE produk SET nama = ?, harga_beli = ?, harga_jual = ?, stok = ?, batas_min = ? WHERE id = ? AND aktif = 1").bind(v.nama, v.beli, v.jual, v.stok, v.min, id).run();
    if (!r.meta.changes) throw new Gagal(404, "Produk tidak ditemukan");
    return json({ ok: true });
  }
  if (tipe === "/api/produk" && id && metode === "DELETE") {
    wajibOwner(); // dinonaktifkan, bukan dihapus: riwayat penjualan tetap utuh
    const r = await DB.prepare("UPDATE produk SET aktif = 0 WHERE id = ? AND aktif = 1").bind(id).run();
    if (!r.meta.changes) throw new Gagal(404, "Produk tidak ditemukan");
    return json({ ok: true });
  }
  if (path === "/api/stok-masuk" && metode === "POST") {
    const b = await bodyJson(req);
    const pid = wajibInt(b.produk_id, 1, 1e9, "Produk"), qty = wajibInt(b.qty, 1, MAKS_QTY, "Jumlah");
    const tgl = b.tgl === undefined ? hariIniUtc() : tglTransaksi(b.tgl);
    const p = await DB.prepare("SELECT id FROM produk WHERE id = ? AND aktif = 1").bind(pid).first();
    if (!p) throw new Gagal(404, "Produk tidak ditemukan");
    await DB.batch([
      DB.prepare("UPDATE produk SET stok = stok + ? WHERE id = ?").bind(qty, pid),
      DB.prepare("INSERT INTO stok_masuk (produk_id, qty, tgl, dibuat_oleh, created_at) VALUES (?, ?, ?, ?, ?)").bind(pid, qty, tgl, user.id, Date.now()),
    ]);
    const { stok } = await DB.prepare("SELECT stok FROM produk WHERE id = ?").bind(pid).first();
    return json({ ok: true, stok });
  }

  // ---------- Penjualan ----------
  if (path === "/api/penjualan" && metode === "GET") {
    const { results } = await DB.prepare(
      "SELECT s.id, s.tgl, s.nama, s.qty, s.harga_jual, s.harga_beli, u.username AS oleh FROM penjualan s LEFT JOIN users u ON u.id = s.dibuat_oleh ORDER BY s.tgl DESC, s.id DESC LIMIT 50"
    ).all();
    return json(owner ? results : results.map((r) => kosongkan(r, "harga_beli")));
  }
  if (path === "/api/penjualan" && metode === "POST") {
    const b = await bodyJson(req);
    const tgl = tglTransaksi(b.tgl), pid = wajibInt(b.produk_id, 1, 1e9, "Produk"), qty = wajibInt(b.qty, 1, MAKS_QTY, "Jumlah");
    const p = await DB.prepare("SELECT id, nama, harga_jual, stok FROM produk WHERE id = ? AND aktif = 1").bind(pid).first();
    if (!p) throw new Gagal(404, "Produk tidak ditemukan");
    if (qty > p.stok) throw new Gagal(409, `Stok ${p.nama} hanya ${p.stok}`);
    const jual = b.harga_jual === undefined || b.harga_jual === null || b.harga_jual === "" ? p.harga_jual : wajibInt(b.harga_jual, 0, MAKS_HARGA, "Harga jual");
    try {
      await DB.batch([
        DB.prepare("UPDATE produk SET stok = stok - ? WHERE id = ?").bind(qty, pid), // CHECK stok >= 0 membatalkan seluruh batch jika kalah balapan
        DB.prepare("INSERT INTO penjualan (tgl, produk_id, nama, qty, harga_beli, harga_jual, dibuat_oleh, created_at) SELECT ?, id, nama, ?, harga_beli, ?, ?, ? FROM produk WHERE id = ?")
          .bind(tgl, qty, jual, user.id, Date.now(), pid),
      ]);
    } catch { throw new Gagal(409, "Stok berubah, coba lagi"); }
    return json({ ok: true, stok: p.stok - qty }, 201);
  }
  if (path === "/api/penjualan/impor" && metode === "POST") return impor(req, env, user, url, owner);
  if (tipe === "/api/penjualan" && id && metode === "DELETE") {
    wajibOwner();
    const s = await DB.prepare("SELECT produk_id, qty FROM penjualan WHERE id = ?").bind(id).first();
    if (!s) throw new Gagal(404, "Penjualan tidak ditemukan");
    await DB.batch([
      DB.prepare("UPDATE produk SET stok = stok + ? WHERE id = ?").bind(s.qty, s.produk_id),
      DB.prepare("DELETE FROM penjualan WHERE id = ?").bind(id),
    ]);
    return json({ ok: true });
  }

  // ---------- Ringkasan & grafik ----------
  if (path === "/api/ringkasan" && metode === "GET") return ringkasan(env, url, owner);

  // ---------- Iklan / promo (owner) ----------
  if (path === "/api/iklan" && metode === "GET") {
    wajibOwner();
    const { results } = await DB.prepare("SELECT id, tgl, keterangan, jumlah FROM iklan_promo ORDER BY tgl DESC, id DESC LIMIT 30").all();
    return json(results);
  }
  if (path === "/api/iklan" && metode === "POST") {
    wajibOwner();
    const b = await bodyJson(req);
    await DB.prepare("INSERT INTO iklan_promo (tgl, keterangan, jumlah, dibuat_oleh, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(tglTransaksi(b.tgl), teksPendek(b.keterangan, 100, "Keterangan"), wajibInt(b.jumlah, 1, MAKS_UANG, "Jumlah"), user.id, Date.now()).run();
    return json({ ok: true }, 201);
  }
  if (tipe === "/api/iklan" && id && metode === "DELETE") {
    wajibOwner();
    const r = await DB.prepare("DELETE FROM iklan_promo WHERE id = ?").bind(id).run();
    if (!r.meta.changes) throw new Gagal(404, "Data tidak ditemukan");
    return json({ ok: true });
  }

  // ---------- Pengaturan (owner) ----------
  if (path === "/api/pengaturan" && metode === "GET") { wajibOwner(); return json(await pengaturan(DB)); }
  if (path === "/api/pengaturan" && metode === "PUT") {
    wajibOwner();
    const b = await bodyJson(req), modal = wajibInt(b.modal_awal, 0, MAKS_UANG, "Modal awal"), tetap = wajibInt(b.biaya_tetap, 0, MAKS_UANG, "Biaya tetap");
    await DB.batch([
      DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES ('modal_awal', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(modal),
      DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES ('biaya_tetap', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(tetap),
    ]);
    return json({ ok: true });
  }

  throw new Gagal(404, "Tidak ditemukan");
}

async function dataProduk(b, DB, idSendiri) {
  const nama = teksPendek(b.nama, 80, "Nama produk");
  const ada = await DB.prepare("SELECT id FROM produk WHERE aktif = 1 AND lower(nama) = lower(?) AND id IS NOT ?").bind(nama, idSendiri).first();
  if (ada) throw new Gagal(409, "Nama produk sudah dipakai");
  return {
    nama,
    beli: wajibInt(b.harga_beli, 0, MAKS_HARGA, "Harga beli"), jual: wajibInt(b.harga_jual, 0, MAKS_HARGA, "Harga jual"),
    stok: wajibInt(b.stok, 0, 1e6, "Stok"), min: wajibInt(b.batas_min, 0, 1e6, "Batas stok menipis"),
  };
}

async function pengaturan(DB) {
  const { results } = await DB.prepare("SELECT kunci, nilai FROM pengaturan").all();
  const p = Object.fromEntries(results.map((r) => [r.kunci, r.nilai]));
  return { modal_awal: p.modal_awal || 0, biaya_tetap: p.biaya_tetap || 0 };
}

async function ringkasan(env, url, owner) {
  const DB = env.DB, sampai = sampaiDari(url);
  const periode = PERIODE.includes(url.searchParams.get("periode")) ? url.searchParams.get("periode") : "harian";
  const kunci = daftarKunci(periode, sampai), isi = kunci.map(() => "?").join(",");
  const ekspr = sqlKunci(periode);
  const jumlah = "COALESCE(SUM(qty * harga_jual), 0) AS omzet, COALESCE(SUM(qty), 0) AS unit, COALESCE(SUM(qty * (harga_jual - harga_beli)), 0) AS laba";
  const kartu = (dari) => DB.prepare(`SELECT ${jumlah} FROM penjualan WHERE tgl >= ? AND tgl <= ?`).bind(dari, sampai);

  const hasil = await DB.batch([
    kartu(sampai), kartu(senin(sampai)), kartu(sampai.slice(0, 7) + "-01"),
    DB.prepare(`SELECT ${ekspr} AS k, ${jumlah} FROM penjualan WHERE ${ekspr} IN (${isi}) GROUP BY k`).bind(...kunci),
    DB.prepare(`SELECT ${sqlKunci(periode, "tgl")} AS k, SUM(jumlah) AS iklan FROM iklan_promo WHERE ${ekspr} IN (${isi}) GROUP BY k`).bind(...kunci),
    DB.prepare("SELECT nama, stok, batas_min FROM produk WHERE aktif = 1 AND stok <= batas_min ORDER BY stok, nama"),
  ]);
  const [hari, minggu, bulan] = [0, 1, 2].map((i) => hasil[i].results[0]);
  const perKunci = new Map(hasil[3].results.map((r) => [r.k, r]));
  const iklanKunci = new Map(hasil[4].results.map((r) => [r.k, r.iklan]));
  const seri = kunci.map((k) => {
    const r = perKunci.get(k) || { omzet: 0, unit: 0, laba: 0 };
    return { k, omzet: r.omzet, unit: r.unit, laba: r.laba, iklan: iklanKunci.get(k) || 0 };
  });
  const out = { sampai, periode, kartu: { hari, minggu, bulan }, seri, menipis: hasil[5].results };

  if (!owner) {
    for (const k of Object.values(out.kartu)) delete k.laba;
    for (const s of seri) kosongkan(s, "laba", "iklan");
    return json(out);
  }
  const tot = await DB.batch([
    DB.prepare("SELECT COALESCE(SUM(qty * (harga_jual - harga_beli)), 0) AS laba, MIN(tgl) AS awal FROM penjualan"),
    DB.prepare("SELECT COALESCE(SUM(jumlah), 0) AS iklan FROM iklan_promo"),
    DB.prepare("SELECT nama, SUM(qty) AS terjual, SUM(qty * harga_jual) AS omzet, SUM(qty * (harga_jual - harga_beli)) AS laba FROM penjualan GROUP BY produk_id, nama ORDER BY laba DESC"),
  ]);
  const p = await pengaturan(DB);
  out.balik_modal = balikModal({ modal: p.modal_awal, laba: tot[0].results[0].laba, iklan: tot[1].results[0].iklan, biayaTetap: p.biaya_tetap, tglAwal: tot[0].results[0].awal, sampai });
  out.per_produk = tot[2].results.map((r) => ({ ...r, margin: r.omzet ? (r.laba / r.omzet) * 100 : 0 }));
  return json(out);
}

// ---------- Impor CSV: pratinjau (default) atau simpan (?simpan=1) ----------
async function impor(req, env, user, url, owner) {
  if (!(req.headers.get("content-type") || "").includes("text/csv")) throw new Gagal(415, "Kirim file sebagai CSV");
  const teks = await req.text();
  if (teks.length > 300000) throw new Gagal(413, "File terlalu besar");
  const csv = parseCsv(teks);
  if (csv.error) throw new Gagal(422, csv.error);
  if (!csv.baris.length) throw new Gagal(422, "Tidak ada baris data");
  if (csv.baris.length > MAKS_BARIS_IMPOR) throw new Gagal(422, `Maksimal ${MAKS_BARIS_IMPOR} baris per file`);

  const { results: daftar } = await env.DB.prepare("SELECT id, nama, harga_beli, harga_jual, stok FROM produk WHERE aktif = 1").all();
  const peta = new Map(daftar.map((p) => [p.nama.trim().toLowerCase(), p]));
  const terpakai = new Map(), batasTgl = tambahHari(hariIniUtc(), 1);

  const baris = csv.baris.map((b) => {
    const r = { no: b.no, tanggal: b.tanggal, produk: b.produk, jumlah: b.jumlah, harga_jual: b.harga_jual, ok: false, error: null };
    const tgl = normalTgl(b.tanggal), p = peta.get(b.produk.toLowerCase()), qty = int(b.jumlah, 1, MAKS_QTY);
    const jual = b.harga_jual === "" ? (p ? p.harga_jual : null) : int(b.harga_jual, 0, MAKS_HARGA);
    if (!tgl || tgl < "2000-01-01" || tgl > batasTgl) r.error = "Tanggal tidak valid (pakai YYYY-MM-DD)";
    else if (!p) r.error = "Produk tidak ditemukan";
    else if (qty === null) r.error = "Jumlah harus bilangan bulat positif";
    else if (jual === null) r.error = "Harga jual harus bilangan bulat";
    else {
      const pakai = (terpakai.get(p.id) || 0) + qty;
      if (pakai > p.stok) r.error = `Stok ${p.nama} tidak cukup (sisa ${p.stok - (terpakai.get(p.id) || 0)})`;
      else { terpakai.set(p.id, pakai); Object.assign(r, { ok: true, pid: p.id, nama: p.nama, tgl, qty, jual, beli: p.harga_beli, total: qty * jual }); }
    }
    return r;
  });
  const okSemua = baris.every((r) => r.ok);
  const pratinjau = {
    ok_semua: okSemua, total_baris: baris.length, baris_salah: baris.filter((r) => !r.ok).length,
    total_omzet: baris.reduce((s, r) => s + (r.total || 0), 0),
    baris: baris.map((r) => ({ no: r.no, tanggal: r.tanggal, produk: r.produk, jumlah: r.jumlah, harga_jual: r.ok ? r.jual : r.harga_jual, total: r.total ?? null, ok: r.ok, error: r.error })),
  };
  if (url.searchParams.get("simpan") !== "1") return json(pratinjau);
  if (!okSemua) return json({ ...pratinjau, error: "Perbaiki baris yang salah dulu. Tidak ada data yang disimpan." }, 422);

  const rows = JSON.stringify(baris.map((r) => ({ tgl: r.tgl, pid: r.pid, nama: r.nama, qty: r.qty, beli: r.beli, jual: r.jual })));
  try {
    await env.DB.batch([
      ...[...terpakai].map(([pid, q]) => env.DB.prepare("UPDATE produk SET stok = stok - ? WHERE id = ?").bind(q, pid)),
      env.DB.prepare(`INSERT INTO penjualan (tgl, produk_id, nama, qty, harga_beli, harga_jual, dibuat_oleh, created_at)
        SELECT json_extract(value, '$.tgl'), json_extract(value, '$.pid'), json_extract(value, '$.nama'), json_extract(value, '$.qty'),
               json_extract(value, '$.beli'), json_extract(value, '$.jual'), ?, ? FROM json_each(?)`).bind(user.id, Date.now(), rows),
    ]);
  } catch { throw new Gagal(409, "Stok berubah saat menyimpan. Pratinjau ulang lalu coba lagi. Tidak ada data yang disimpan."); }
  return json({ ok: true, tersimpan: baris.length });
}
