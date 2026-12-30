/**
 * Pembungkus Laundry DB (percobaan). Menampilkan aplikasi di dalam bingkai dan mencetak gambar nota yang dikirimnya.
 * Tidak menyimpan data nota. Yang disimpan di HP hanya alamat aplikasi dan pilihan kecepatan.
 */
(function () {
  'use strict';
  var KUNCI = 'pembungkus_alamat', KUNCI_CARA = 'pembungkus_cara', VERSI = 'PEMBUNGKUS UJI 4';
  var ambil = function (id) { return document.getElementById(id); };
  var bingkai = ambil('bingkai'), pasangan = null, antre = null, terakhir = '', catatan = [];

  if (window.top !== window.self) { document.body.textContent = 'Buka halaman ini langsung, bukan dari dalam situs lain.'; return; }

  function catat(teks) {
    var b = new Date().toTimeString().substring(0, 8) + ' ' + teks;
    catatan.push(b);
    ambil('log').value = [VERSI, navigator.userAgent].concat(catatan).join('\n');
    kirim({ jenis: 'catatan', teks: b });
  }
  function kirim(pesan) { if (pasangan) pasangan.jendela.postMessage(Object.assign({ laundry: 1 }, pesan), pasangan.asal); }
  function gambarStatus(teks) {
    var siap = Printer.tersambung(), sibuk = Printer.sibuk();
    ambil('titik').className = sibuk ? 'sibuk' : siap ? 'siap' : '';
    ambil('status').textContent = teks || (sibuk ? 'Mencetak...' : siap ? 'Printer siap: ' + Printer.nama() : 'Printer belum tersambung');
    ambil('sambung').hidden = siap || !!antre; // nota yang menunggu punya tombolnya sendiri
  }
  var dulu = false;
  Printer.saatBerubah(function () {
    var siap = Printer.tersambung();
    if (siap !== dulu) { dulu = siap; catat(siap ? 'printer tersambung: ' + Printer.nama() : 'printer terputus'); }
    gambarStatus();
  });

  async function sambungkan() {
    [ambil('sambung'), ambil('lanjut')].forEach(function (t) { t.disabled = true; });
    gambarStatus('Menyambungkan...');
    try {
      if (!(await Printer.sambungUlang())) await Printer.pilih();
      gambarStatus();
      return true;
    } catch (e) {
      var batal = e.name === 'NotFoundError';
      catat('sambung ' + (batal ? 'dibatalkan atau printer tidak ditemukan' : 'GAGAL: ' + e.message));
      gambarStatus(batal ? 'Printer belum dipilih' : e.message);
      return false;
    } finally { [ambil('sambung'), ambil('lanjut')].forEach(function (t) { t.disabled = false; }); }
  }

  /** Kedua tombol sambung memakai ini, supaya nota yang menunggu selalu diteruskan ke printer. */
  async function sambungLaluCetak() { if (await sambungkan() && antre) kerjakan(antre); }

  function periksa(p) {
    var baik = typeof p.id === 'string' && p.id.length <= 60 && Array.isArray(p.halaman) && p.halaman.length > 0 && p.halaman.length <= 2;
    return baik && p.halaman.every(function (h) {
      return h && (h.lebar === 384 || h.lebar === 576) && Number.isInteger(h.tinggi) && h.tinggi > 0 && h.tinggi <= 8000 &&
        h.data instanceof Uint8Array && h.data.length === h.lebar / 8 * h.tinggi;
    });
  }
  function tutupAntre() { antre = null; ambil('tunggu').hidden = true; }
  async function kerjakan(p) {
    tutupAntre();
    try {
      var h = await Printer.cetak(p.halaman, ambil('cara').value);
      catat('terkirim ke printer: ' + h.byte + ' byte, ' + h.detik + ' detik, cara ' + ambil('cara').value);
      kirim({ jenis: 'hasil', id: p.id, hasil: 'terkirim' });
      gambarStatus('Terkirim. Periksa kertasnya.');
    } catch (e) {
      catat('cetak GAGAL: ' + e.message);
      kirim({ jenis: 'hasil', id: p.id, hasil: 'gagal', pesan: e.message });
      gambarStatus('Gagal: ' + e.message + ' Periksa kertas sebelum mencetak lagi.');
    }
  }
  async function terima(p) {
    if (!periksa(p)) { catat('permintaan cetak ditolak: isinya tidak sah'); return; }
    if (p.id === terakhir) return; // pesan yang sama tidak dicetak dua kali
    terakhir = p.id;
    if (Printer.sibuk() || antre) { kirim({ jenis: 'hasil', id: p.id, hasil: 'gagal', pesan: 'Masih ada nota lain yang menunggu.' }); return; }
    catat('nota diterima: ' + p.halaman.map(function (h) { return h.lebar + 'x' + h.tinggi; }).join(' + ') + ' titik');
    antre = p;
    if (!Printer.tersambung()) { gambarStatus('Menyambungkan...'); await Printer.sambungUlang(); if (antre !== p) return; }
    if (Printer.tersambung()) return kerjakan(p);
    gambarStatus();
    ambil('pesan').textContent = 'Nota siap dicetak, tetapi printer belum tersambung.';
    ambil('tunggu').hidden = false;
    kirim({ jenis: 'hasil', id: p.id, hasil: 'menunggu' });
  }

  /** Hanya halaman Google di dalam bingkai kita yang didengar. */
  function dariBingkai(e) {
    if (!/^https:\/\/[a-z0-9-]+-script\.googleusercontent\.com$/.test(e.origin)) return false;
    for (var w = e.source, i = 0; w && i < 6; i++, w = w.parent) { if (w === bingkai.contentWindow) return true; if (w === w.parent) return false; }
    return false;
  }
  window.addEventListener('message', function (e) {
    var p = e.data;
    if (!p || p.laundry !== 1 || !dariBingkai(e)) return;
    if (p.jenis === 'halo') {
      pasangan = { jendela: e.source, asal: e.origin };
      kirim({ jenis: 'siap' });
      catat('aplikasi terhubung dengan pembungkus');
    } else if (p.jenis === 'cetak' && pasangan && e.source === pasangan.jendela) terima(p);
  });

  function buka() {
    var a = localStorage.getItem(KUNCI);
    ambil('awal').hidden = !!a; bingkai.hidden = !a;
    if (a) { bingkai.src = a; catat('aplikasi dibuka'); }
  }
  ambil('simpan').addEventListener('click', function () {
    var a = ambil('alamat').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(a)) { ambil('salah').textContent = 'Alamatnya belum benar. Awalnya https://script.google.com/ dan akhirnya /exec.'; return; }
    localStorage.setItem(KUNCI, a); ambil('alamat').value = ''; ambil('salah').textContent = ''; buka();
  });
  ambil('ganti').addEventListener('click', function () {
    localStorage.removeItem(KUNCI); pasangan = null; tutupAntre(); gambarStatus(); bingkai.removeAttribute('src'); ambil('panel').hidden = true; buka();
  });
  ambil('menu').addEventListener('click', function () {
    var p = ambil('panel'); p.hidden = !p.hidden; this.setAttribute('aria-expanded', String(!p.hidden));
  });
  ambil('cek').addEventListener('click', async function () {
    var t = this; t.disabled = true;
    try { if (Printer.tersambung() || await sambungkan()) await Printer.cek(catat); } catch (e) { catat('cek GAGAL: ' + e.message); }
    t.disabled = false;
  });
  ambil('cara').value = localStorage.getItem(KUNCI_CARA) === 'aman' ? 'aman' : 'cepat';
  ambil('cara').addEventListener('change', function () { localStorage.setItem(KUNCI_CARA, this.value); });
  ambil('sambung').addEventListener('click', sambungLaluCetak);
  ambil('lanjut').addEventListener('click', sambungLaluCetak);
  ambil('batal').addEventListener('click', function () { var p = antre; tutupAntre(); gambarStatus(); if (p) { catat('cetak dibatalkan'); kirim({ jenis: 'hasil', id: p.id, hasil: 'batal' }); } });
  catat(navigator.bluetooth ? 'Bluetooth didukung browser ini' : 'Bluetooth TIDAK didukung browser ini');
  gambarStatus(); buka();
})();
