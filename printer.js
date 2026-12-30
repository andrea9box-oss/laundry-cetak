/**
 * Printer thermal lewat Bluetooth (BLE). Menerima gambar nota hitam putih, mengirimnya sebagai perintah ESC/POS.
 * Berhasil dikirim TIDAK berarti kertas pasti keluar: printer tidak memberi kepastian itu.
 */
var Printer = (function () {
  'use strict';
  // Pasangan layanan dan saluran tulis. Yang pertama terbukti di VSC MP58M (bernama RPP02N) pada 30 Desember 2026.
  var SALURAN = [[0xFF00, 0xFF02], [0x18F0, 0x2AF1]];
  var CARA = { cepat: { potong: 200, balas: false }, aman: { potong: 100, balas: true } };
  var PITA = 128; // tinggi satu potongan gambar, supaya nota panjang tidak dikirim sebagai satu gambar raksasa
  var alat = null, tulis = null, sibuk = false, ubah = function () {};

  function tersambung() { return !!(alat && alat.gatt.connected && tulis); }
  function batasWaktu(janji, detik, pesan) {
    var t;
    return Promise.race([janji, new Promise(function (_, tolak) { t = setTimeout(function () { tolak(new Error(pesan)); }, detik * 1000); })])
      .finally(function () { clearTimeout(t); });
  }
  function putus() { tulis = null; ubah(); }

  async function buka() {
    tulis = null;
    var server = await batasWaktu(alat.gatt.connect(), 15, 'Printer tidak menjawab.');
    for (var i = 0; i < SALURAN.length && !tulis; i++) {
      try { tulis = await (await server.getPrimaryService(SALURAN[i][0])).getCharacteristic(SALURAN[i][1]); } catch (e) { /* coba saluran berikutnya */ }
    }
    if (!tulis) { alat.gatt.disconnect(); throw new Error('Printer ini tidak dikenali.'); }
    ubah();
  }
  /** Harus dipanggil dari ketukan pengguna, karena browser menampilkan daftar perangkat. */
  async function pilih() {
    if (!navigator.bluetooth) throw new Error('Browser ini tidak mendukung Bluetooth. Pakai Chrome di Android.');
    var layanan = SALURAN.map(function (s) { return s[0]; });
    var baru = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'RPP' }].concat(layanan.map(function (l) { return { services: [l] }; })), optionalServices: layanan
    });
    if (alat && alat !== baru) { alat.removeEventListener('gattserverdisconnected', putus); alat.gatt.disconnect(); }
    if (alat !== baru) { alat = baru; alat.addEventListener('gattserverdisconnected', putus); }
    await buka();
  }
  /** Menyambung ulang printer yang sudah dipilih. false bila belum pernah dipilih atau printernya tidak menjawab. */
  async function sambungUlang() {
    if (tersambung()) return true;
    if (!alat) return false;
    try { await buka(); return true; } catch (e) { return false; }
  }

  /** halaman: [{ lebar, tinggi, data }], 1 bit per titik, 1 = hitam, baris demi baris. */
  function perintah(halaman) {
    var bagian = [[0x1B, 0x40]];
    halaman.forEach(function (h) {
      var b = h.lebar / 8;
      for (var y = 0; y < h.tinggi; y += PITA) {
        var t = Math.min(PITA, h.tinggi - y);
        bagian.push([0x1D, 0x76, 0x30, 0, b & 255, b >> 8, t & 255, t >> 8], h.data.subarray(y * b, (y + t) * b));
      }
      bagian.push([0x1B, 0x64, 4]); // maju 4 baris supaya nota bisa disobek
    });
    var n = bagian.reduce(function (j, x) { return j + x.length; }, 0), hasil = new Uint8Array(n), k = 0;
    bagian.forEach(function (x) { hasil.set(x, k); k += x.length; });
    return hasil;
  }
  /** Tidak pernah mengulang sendiri setelah gagal di tengah, supaya nota tidak tercetak dua kali. */
  async function cetak(halaman, cara) {
    if (sibuk) throw new Error('Printer masih mencetak.');
    if (!tersambung()) throw new Error('Printer belum tersambung.');
    sibuk = true; ubah();
    try {
      var isi = perintah(halaman), c = CARA[cara] || CARA.cepat, saluran = tulis, mulai = performance.now();
      for (var i = 0; i < isi.length; i += c.potong) {
        if (!tersambung()) throw new Error('Sambungan printer terputus di tengah.');
        var p = isi.slice(i, i + c.potong);
        await batasWaktu(c.balas ? saluran.writeValueWithResponse(p) : saluran.writeValueWithoutResponse(p), 10, 'Printer berhenti menerima data.');
      }
      return { byte: isi.length, detik: Math.round((performance.now() - mulai) / 100) / 10 };
    } finally { sibuk = false; ubah(); }
  }
  return {
    pilih: pilih, sambungUlang: sambungUlang, cetak: cetak, tersambung: tersambung,
    sibuk: function () { return sibuk; }, nama: function () { return alat ? alat.name || 'Printer' : ''; }, saatBerubah: function (f) { ubah = f; }
  };
})();
