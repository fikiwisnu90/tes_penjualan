// Uji integrasi API terhadap `wrangler dev` lokal. Hanya untuk database LOKAL yang baru (urutan tes saling bergantung).
//   rm -rf .wrangler
//   npx wrangler d1 migrations apply DB --local
//   node scripts/seed-user.mjs bos rahasia123 owner > seed.sql
//   node scripts/seed-user.mjs kasir rahasia456 admin >> seed.sql
//   npx wrangler d1 execute DB --local --file=seed.sql && rm seed.sql
//   npx wrangler dev --port 8799        # terminal lain
//   node scripts/tes-integrasi.mjs
const B = "http://localhost:8799"; let gagal = 0;
const ok = (c, m) => { if (!c) { gagal++; console.log("GAGAL:", m); } else console.log("ok:", m); };
async function masuk(u, p) { const r = await fetch(B + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: p }) }); return r.headers.get("set-cookie").split(";")[0]; }
const req = (ck) => async (m, path, body, ct = "application/json") => { const r = await fetch(B + path, { method: m, headers: { cookie: ck, ...(body !== undefined ? { "content-type": ct } : {}) }, body: body === undefined ? undefined : (ct === "application/json" ? JSON.stringify(body) : body) }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const O = req(await masuk("bos", "rahasia123")), A = req(await masuk("kasir", "rahasia456"));
const hari = new Date().toISOString().slice(0, 10);

ok((await O("GET", "/api/me")).j.role === "owner", "me owner"); ok((await A("GET", "/api/me")).j.role === "admin", "me admin");
ok((await fetch(B + "/api/produk")).status === 401, "tanpa login 401");
// produk
ok((await A("POST", "/api/produk", { nama: "X", harga_beli: 1, harga_jual: 2, stok: 1, batas_min: 1 })).s === 403, "admin tak boleh tambah produk");
let r = await O("POST", "/api/produk", { nama: "Kopi", harga_beli: 8000, harga_jual: 18000, stok: 10, batas_min: 3 }); ok(r.s === 201, "owner tambah produk"); const kopi = r.j.id;
r = await O("POST", "/api/produk", { nama: "kopi", harga_beli: 1, harga_jual: 2, stok: 1, batas_min: 1 }); ok(r.s === 409, "nama kembar ditolak");
r = await O("POST", "/api/produk", { nama: "Roti", harga_beli: 7000, harga_jual: 15000, stok: 5, batas_min: 2 }); const roti = r.j.id;
ok((await O("POST", "/api/produk", { nama: "Z", harga_beli: -1, harga_jual: 2, stok: 1, batas_min: 1 })).s === 400, "harga negatif ditolak");
r = await A("GET", "/api/produk"); ok(r.j.length === 2 && !("harga_beli" in r.j[0]), "admin tak lihat harga beli");
ok("harga_beli" in (await O("GET", "/api/produk")).j[0], "owner lihat harga beli");
// penjualan
r = await A("POST", "/api/penjualan", { tgl: hari, produk_id: kopi, qty: 4 }); ok(r.s === 201 && r.j.stok === 6, "admin jual 4 -> stok 6");
r = await A("POST", "/api/penjualan", { tgl: hari, produk_id: kopi, qty: 7 }); ok(r.s === 409, "jual melebihi stok ditolak");
r = await A("POST", "/api/penjualan", { tgl: hari, produk_id: kopi, qty: 1, harga_jual: 15000 }); ok(r.s === 201, "jual dengan diskon (15000)");
ok((await A("POST", "/api/penjualan", { tgl: "2099-01-01", produk_id: kopi, qty: 1 })).s === 400, "tanggal masa depan ditolak");
ok((await A("POST", "/api/penjualan", { tgl: hari, produk_id: kopi, qty: 1.5 })).s === 400, "jumlah desimal ditolak");
r = await A("GET", "/api/penjualan"); ok(r.j.length === 2 && !("harga_beli" in r.j[0]), "admin lihat riwayat tanpa harga beli");
ok((await A("DELETE", "/api/penjualan/1")).s === 403, "admin tak boleh batalkan");
// stok masuk
r = await A("POST", "/api/stok-masuk", { produk_id: roti, qty: 5 }); ok(r.s === 200 && r.j.stok === 10, "stok masuk roti -> 10");
// CSV
const csv = `tanggal;produk;jumlah;harga_jual\n${hari};Roti;2;\n01/12/2026;kopi;1;17000\n${hari};Tidak Ada;1;\n${hari};Roti;abc;\n${hari};Kopi;99;\n`;
r = await A("POST", "/api/penjualan/impor", csv, "text/csv"); ok(r.s === 200 && !r.j.ok_semua && r.j.baris_salah === 3 && r.j.baris[2].error.includes("tidak ditemukan"), "pratinjau CSV: 3 baris salah");
r = await A("POST", "/api/penjualan/impor?simpan=1", csv, "text/csv"); ok(r.s === 422, "simpan CSV bermasalah ditolak");
ok((await A("GET", "/api/produk")).j.find((p) => p.id === roti).stok === 10, "stok tak berubah saat ditolak");
const csvOk = `tanggal,produk,jumlah,harga_jual\n${hari},Roti,2,\n01/12/2026,kopi,1,17000\n`;
r = await A("POST", "/api/penjualan/impor?simpan=1", csvOk, "text/csv"); ok(r.s === 200 && r.j.tersimpan === 2, "simpan CSV valid 2 baris");
const p2 = (await A("GET", "/api/produk")).j; ok(p2.find((p) => p.id === roti).stok === 8 && p2.find((p) => p.id === kopi).stok === 4, "stok terpotong benar (roti 8, kopi 4)");
// iklan & pengaturan
ok((await A("GET", "/api/iklan")).s === 403 && (await A("GET", "/api/pengaturan")).s === 403, "admin tak boleh iklan/pengaturan");
ok((await O("POST", "/api/iklan", { tgl: hari, keterangan: "Iklan IG", jumlah: 50000 })).s === 201, "owner catat iklan");
ok((await O("PUT", "/api/pengaturan", { modal_awal: 1000000, biaya_tetap: 100000 })).s === 200, "owner atur modal");
// ringkasan
r = await A("GET", `/api/ringkasan?sampai=${hari}&periode=mingguan`); const t = JSON.stringify(r.j);
ok(r.s === 200 && !t.includes("laba") && !t.includes("balik_modal") && !t.includes("iklan"), "ringkasan admin tanpa laba/balik modal/iklan");
ok(r.j.kartu.hari.unit === 7 && r.j.kartu.hari.omzet === 4*18000+15000+2*15000, `kartu hari: unit 7 (omzet ${r.j.kartu.hari.omzet})`);
r = await O("GET", `/api/ringkasan?sampai=${hari}&periode=harian`);
const lbKopi = 4*(18000-8000) + (15000-8000), lbRoti = 2*(15000-7000);
ok(r.j.kartu.hari.laba === lbKopi + lbRoti, `laba hari = ${lbKopi + lbRoti} (diskon terhitung)`);
ok(r.j.balik_modal.diatur && r.j.balik_modal.iklan === 50000, "balik modal: iklan terhitung");
ok(r.j.seri.length === 14 && r.j.seri.at(-1).k === hari, "seri harian 14 titik");
ok(r.j.per_produk.length === 2, "untung per produk");
ok(!r.j.menipis.some((m) => m.nama === "Kopi"), "kopi stok 4 > batas 3 -> belum menipis");
// batalkan penjualan
const rid = (await O("GET", "/api/penjualan")).j[0].id; const stokSblm = (await O("GET", "/api/produk")).j.reduce((a, p) => a + p.stok, 0);
ok((await O("DELETE", "/api/penjualan/" + rid)).s === 200 && (await O("GET", "/api/produk")).j.reduce((a, p) => a + p.stok, 0) > stokSblm, "owner batalkan penjualan -> stok kembali");
// hapus produk
ok((await O("DELETE", "/api/produk/" + roti)).s === 200 && (await O("GET", "/api/produk")).j.length === 1, "produk dinonaktifkan");
// CSRF
const x = await fetch(B + "/api/pengaturan", { method: "PUT", headers: { cookie: "sesi=x", origin: "http://jahat.example", "content-type": "application/json" }, body: "{}" }); ok(x.status === 401, "tanpa sesi valid 401");
console.log(gagal ? `\n${gagal} GAGAL` : "\nSEMUA LULUS");
