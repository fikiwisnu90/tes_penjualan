import test from "node:test";
import assert from "node:assert/strict";
import { tglValid, senin, daftarKunci, balikModal, normalTgl, parseCsv, selisihHari } from "../src/hitung.js";

test("tanggal valid dan tidak valid", () => {
  assert.ok(tglValid("2026-12-12"));
  assert.ok(!tglValid("2026-02-30"));
  assert.ok(!tglValid("12-12-2026"));
  assert.equal(normalTgl("5/3/2026"), "2026-03-05");
  assert.equal(normalTgl("2026-03-05"), "2026-03-05");
  assert.equal(normalTgl("31/02/2026"), null);
});

test("senin dan daftar kunci periode", () => {
  assert.equal(senin("2026-12-12"), "2026-12-07"); // Sabtu -> Senin
  assert.equal(senin("2026-12-07"), "2026-12-07");
  assert.equal(senin("2026-12-13"), "2026-12-07"); // Minggu
  const h = daftarKunci("harian", "2026-12-12");
  assert.equal(h.length, 14); assert.equal(h.at(-1), "2026-12-12"); assert.equal(h[0], "2026-11-29");
  const m = daftarKunci("mingguan", "2026-12-12");
  assert.equal(m.length, 8); assert.equal(m.at(-1), "2026-12-07");
  const b = daftarKunci("bulanan", "2026-02-10");
  assert.deepEqual(b, ["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"]);
});

test("balik modal: dihitung setelah iklan dan biaya tetap", () => {
  const sampai = "2026-12-12", tglAwal = "2026-09-13"; // 90 hari = 3 bulan
  assert.equal(selisihHari(tglAwal, sampai), 90);
  const r = balikModal({ modal: 10_000_000, laba: 6_000_000, iklan: 1_000_000, biayaTetap: 1_000_000, tglAwal, sampai });
  assert.equal(r.biaya_tetap_total, 3_000_000);
  assert.equal(r.bersih, 2_000_000);
  assert.equal(r.persen, 20);
  assert.equal(r.sisa, 8_000_000);
  assert.equal(r.bulan_lagi, 12);
});

test("balik modal: belum diatur, rugi, dan sudah kembali", () => {
  assert.equal(balikModal({ modal: 0, laba: 1, iklan: 0, biayaTetap: 0, tglAwal: null, sampai: "2026-12-12" }).diatur, false);
  const rugi = balikModal({ modal: 5_000_000, laba: 1_000_000, iklan: 0, biayaTetap: 2_000_000, tglAwal: "2026-10-13", sampai: "2026-12-12" });
  assert.equal(rugi.persen, 0); assert.equal(rugi.bulan_lagi, null);
  const lunas = balikModal({ modal: 1_000_000, laba: 5_000_000, iklan: 0, biayaTetap: 0, tglAwal: "2026-12-01", sampai: "2026-12-12" });
  assert.equal(lunas.persen, 100); assert.equal(lunas.bulan_lagi, 0);
});

test("CSV: koma, titik koma, kutip, BOM, dan kolom wajib", () => {
  const a = parseCsv("﻿tanggal,produk,jumlah,harga_jual\r\n2026-12-01,\"Kopi, Susu\",3,\r\n\r\n2026-12-02,Roti,2,14000\r\n");
  assert.equal(a.baris.length, 2);
  assert.deepEqual(a.baris[0], { no: 2, tanggal: "2026-12-01", produk: "Kopi, Susu", jumlah: "3", harga_jual: "" });
  assert.equal(a.baris[1].no, 4);
  const b = parseCsv("Tanggal;Produk;Jumlah\n01/12/2026;Roti;2");
  assert.equal(b.baris[0].produk, "Roti");
  assert.match(parseCsv("a,b,c\n1,2,3").error, /Kolom wajib/);
  assert.match(parseCsv("").error, /kosong/);
});
