/**
 * Printer thermal lewat Bluetooth (BLE). Menerima gambar nota hitam putih, mengirimnya sebagai perintah ESC/POS.
 * Berhasil dikirim TIDAK berarti kertas pasti keluar: printer tidak memberi kepastian itu.
 */
var Printer = (function () {
  'use strict';
  // Pasangan layanan dan saluran tulis. Yang pertama terbukti di VSC MP58M (bernama RPP02N) pada 30 Desember 2026.
  var SALURAN = [[0xFF00, 0xFF02], [0x18F0, 0x2AF1]];
  // laju = perkiraan hati-hati baris yang dicetak per detik; tunggak = data yang boleh menunggu di printer.
  // Tanpa batas ini tampungan MP58M penuh pada nota panjang, datanya hilang, dan tercetak huruf aneh (30 Desember 2026).
  var CARA = { cepat: { potong: 200, balas: false, laju: 160, tunggak: 4000 }, aman: { potong: 100, balas: true, laju: 120, tunggak: 2000 } };
  var PITA = 128; // tinggi satu potongan gambar, supaya nota panjang tidak dikirim sebagai satu gambar raksasa
  var SOBEK = 120; // 15 mm, 8 titik per mm
  var alat = null, tulis = null, sibuk = false, ubah = function () {};
  var antre = [], hitung = 0; // perkiraan data yang sudah dikirim tetapi belum dicetak, termasuk dari nota sebelumnya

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

  /** Satu potongan gambar mulai baris y setinggi t, selebar b byte dari kiri. Sisanya di kanan memang kosong. */
  function potongan(h, y, t, b) {
    var asal = h.lebar / 8, isi = new Uint8Array(8 + b * t);
    isi.set([0x1D, 0x76, 0x30, 0, b & 255, b >> 8, t & 255, t >> 8]);
    for (var i = 0; i < t; i++) isi.set(h.data.subarray((y + i) * asal, (y + i) * asal + b), 8 + i * b);
    return isi;
  }
  /** Membagi gambar menjadi potongan yang jumlah datanya paling sedikit, dengan membuang bagian kanan yang kosong. */
  function bagi(h) {
    var b = h.lebar / 8, isi = [], hemat = [0], dari = [0], hasil = [], y, k;
    for (y = 0; y < h.tinggi; y++) { k = b; while (k > 1 && !h.data[y * b + k - 1]) k--; isi.push(k); }
    for (y = 1; y <= h.tinggi; y++) {
      var lebar = 1; hemat[y] = Infinity;
      for (k = y - 1; k >= 0 && y - k <= PITA; k--) {
        lebar = Math.max(lebar, isi[k]);
        var n = hemat[k] + 8 + lebar * (y - k);
        if (n < hemat[y]) { hemat[y] = n; dari[y] = k; }
      }
    }
    for (y = h.tinggi; y > 0; y = dari[y]) hasil.unshift(potongan(h, dari[y], y - dari[y], Math.max.apply(null, isi.slice(dari[y], y))));
    return hasil;
  }
  /** Kertas kosong untuk menyobek, dikirim sebagai gambar karena di MP58M perintah maju kertas tidak menghasilkan jarak. */
  function jarak(lebar, garis) {
    var b = lebar / 8, h = { lebar: lebar, tinggi: SOBEK, data: new Uint8Array(b * SOBEK) };
    if (garis) for (var i = 0; i < b * 2; i++) h.data[SOBEK / 2 * b + i] = i % b % 2 ? 0 : 0xFF;
    return bagi(h);
  }
  /** halaman: [{ lebar, tinggi, data }], 1 bit per titik, 1 = hitam, baris demi baris. Hasil: potongan perintah berurutan. */
  function perintah(halaman) {
    var bagian = [new Uint8Array([0x1B, 0x40])];
    halaman.forEach(function (h, i) { bagian = bagian.concat(bagi(h), jarak(h.lebar, i < halaman.length - 1)); });
    return bagian;
  }
  function gabung(bagian) {
    var hasil = new Uint8Array(bagian.reduce(function (j, x) { return j + x.length; }, 0)), k = 0;
    bagian.forEach(function (x) { hasil.set(x, k); k += x.length; });
    return hasil;
  }
  function tidur(md) { return new Promise(function (r) { setTimeout(r, md); }); }
  /** Mengurangi antrean sesuai waktu yang berlalu, lalu mengembalikan byte yang diperkirakan masih menunggu. */
  function sisaAntre(laju) {
    var kini = performance.now(), baris = (kini - hitung) / 1000 * laju;
    hitung = kini;
    while (antre.length && antre[0].baris <= baris) baris -= antre.shift().baris;
    if (antre.length) { antre[0].byte *= 1 - baris / antre[0].baris; antre[0].baris -= baris; }
    return antre.reduce(function (j, x) { return j + x.byte; }, 0);
  }
  async function tulisSatu(p, balas) {
    if (!tersambung()) throw new Error('Sambungan printer terputus di tengah.');
    await batasWaktu(balas ? tulis.writeValueWithResponse(p) : tulis.writeValueWithoutResponse(p), 10, 'Printer berhenti menerima data.');
  }
  /** Tidak pernah mengulang sendiri setelah gagal di tengah, supaya nota tidak tercetak dua kali. */
  async function cetak(halaman, cara) {
    if (sibuk) throw new Error('Printer masih mencetak.');
    if (!tersambung()) throw new Error('Printer belum tersambung.');
    sibuk = true; ubah();
    try {
      var c = CARA[cara] || CARA.cepat, bagian = perintah(halaman), isi = gabung(bagian), mulai = performance.now(), ke = 0, akhir = bagian[0].length;
      for (var i = 0; i < isi.length; i += c.potong) {
        while (sisaAntre(c.laju) > c.tunggak) { if (!tersambung()) break; await tidur(20); }
        var p = isi.slice(i, i + c.potong), baris = 0;
        await tulisSatu(p, c.balas);
        for (var a = i; a < i + p.length;) { // baris kertas yang diwakili data ini
          while (a >= akhir) akhir += bagian[++ke].length;
          var b = Math.min(akhir, i + p.length);
          if (ke) baris += (bagian[ke][6] + bagian[ke][7] * 256) * (b - a) / bagian[ke].length;
          a = b;
        }
        antre.push({ byte: p.length, baris: baris });
      }
      return { byte: isi.length, detik: Math.round((performance.now() - mulai) / 100) / 10 };
    } finally { sibuk = false; ubah(); }
  }

  /**
   * Memeriksa apakah printer bisa memberi tahu saat data selesai dicetak. Mencetak garis tipis 5 cm.
   * Bila jawaban "status sesudah gambar" baru datang setelah kertas keluar, jawaban itu bisa dipakai mengatur kecepatan.
   */
  async function cek(lapor) {
    if (sibuk) throw new Error('Printer masih mencetak.');
    if (!tersambung()) throw new Error('Printer belum tersambung.');
    sibuk = true; ubah();
    var dengar = [], mulai = performance.now(), tahap = 'awal';
    function terima(e) {
      var v = e.target.value, x = [];
      for (var i = 0; i < v.byteLength && i < 20; i++) x.push(('0' + v.getUint8(i).toString(16)).slice(-2));
      lapor('cek: ' + tahap + ' +' + Math.round(performance.now() - mulai) + ' md, saluran ' + e.target.uuid.substring(4, 8) + ': ' + x.join(' '));
    }
    try {
      while (sisaAntre(CARA.aman.laju) > 0) await tidur(50);
      var semua = await tulis.service.getCharacteristics();
      for (var i = 0; i < semua.length; i++) if (semua[i].properties.notify) {
        semua[i].addEventListener('characteristicvaluechanged', terima); dengar.push(semua[i]);
        try { await semua[i].startNotifications(); } catch (e) { lapor('cek: saluran ' + semua[i].uuid.substring(4, 8) + ' tidak bisa didengar'); }
      }
      await tidur(500);
      tahap = 'status langsung'; mulai = performance.now();
      await tulisSatu(new Uint8Array([0x10, 0x04, 0x04]), false); await tidur(1500);
      var h = { lebar: 384, tinggi: 400, data: new Uint8Array(48 * 400).fill(0) };
      for (var y = 0; y < 400; y++) h.data[y * 48] = 0x18;
      tahap = 'status sesudah gambar'; mulai = performance.now();
      var isi = gabung([new Uint8Array([0x1B, 0x40])].concat(bagi(h), [new Uint8Array([0x1D, 0x72, 0x01])], jarak(384, false)));
      for (i = 0; i < isi.length; i += 100) await tulisSatu(isi.slice(i, i + 100), false);
      lapor('cek: gambar 400 baris terkirim dalam ' + Math.round(performance.now() - mulai) + ' md');
      await tidur(8000);
      lapor('cek: selesai');
    } finally {
      for (i = 0; i < dengar.length; i++) { dengar[i].removeEventListener('characteristicvaluechanged', terima); try { await dengar[i].stopNotifications(); } catch (e) { /* sambungan sudah putus */ } }
      sibuk = false; ubah();
    }
  }
  return {
    pilih: pilih, sambungUlang: sambungUlang, cetak: cetak, cek: cek, tersambung: tersambung,
    sibuk: function () { return sibuk; }, nama: function () { return alat ? alat.name || 'Printer' : ''; }, saatBerubah: function (f) { ubah = f; }
  };
})();
