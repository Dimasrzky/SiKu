import { komponenDitagihkan, type PeriodeTahunAjaran, type RiwayatTagih } from './komponenTagihan'
import { bacaAlokasi, rincianKomponen, type AlokasiKomponen, type ItemRincian } from './rincianKomponen'

// Aturan hitung ulang tagihan yang SUDAH terbit — satu-satunya sumber kebenaran. Dipakai
// /api/recalculate-tagihan (yang menulis) dan halaman Tagihan Aktif (yang menampilkan,
// lalu meminta route itu menulis). Penerbitan tagihan baru ada di lib/generateTagihan.
//
// Diputuskan 2 Okt 2026:
// - yang dihitung ulang hanya tagihan bulan berjalan yang belum lunas;
// - komponen individu yang ditambahkan setelah tagihan terbit dicatat di rincian tagihan
//   itu (tagihan_item), supaya tidak ditagihkan lagi bulan depan dan rincian = total;
// - tagihan lunas dan tagihan bulan-bulan lalu tidak pernah diubah — beasiswa atau
//   komponen baru untuk siswanya berlaku mulai tagihan berikutnya. Satu pengecualian
//   (2 Nov 2026): rincian tagihan bulan lalu yang tidak menjumlah ke totalnya karena hitung
//   ulang versi lama diselaraskan, totalnya tetap (selaraskanRincianLama).
//
// Diputuskan 20 Okt 2026: komponen individu yang komponennya juga ada di paket kelas
// siswa MENGGANTI nominal paket untuk siswa itu (mis. SPP 250rb, paket 200rb), bukan
// ditambahkan. Nominal rincian tagihan bulan berjalan yang belum lunas mengikuti keadaan
// hari ini: komponen individu siswa, lalu paket kelasnya — jadi mengubah atau menghapus
// komponen individu, atau mengubah nominal paket, ikut menyesuaikan tagihan itu.
//
// Diputuskan 1 Des 2026 (masukan bendahara — siswa pindahan):
// - komponen individu sekali bayar / per semester yang belum pernah ditagih dalam
//   cakupannya langsung masuk tagihan bulan berjalan, walau tagihan itu sudah LUNAS
//   (susulanTagihanLunas) atau komponennya ada di paket kelas siswa. Komponen individu
//   rutin tidak membuka tagihan yang lunas: ia baru ditagih bulan depan;
// - komponen yang sudah dibayar penuh tidak pernah diubah lagi. Tanpa ini tagihan lunas
//   yang terbuka lagi ikut dihitung ulang, termasuk komponen yang kuitansinya sudah ada;
// - potongan untuk tagihan bulan-bulan lalu tetap tidak pernah masuk sendiri. Bendahara
//   memilihnya satu per satu (lib/potonganSebelumnya).
//
// Tagihan yang dibuat lebih dulu karena dibayar di muka hanya berisi komponen bulanan. Saat
// bulannya tiba, komponen lain yang ditagihkan bulan itu ditambahkan lewat `saatTiba`
// (lib/bayarDiMuka komponenSaatTiba) — lunas atau belum.
//
// Beasiswa, komponen individu, dan paket yang dipakai adalah keadaan HARI INI. Itu sebabnya
// cakupannya sempit: memakainya pada bulan lalu mencabut potongan dari bulan saat
// beasiswa masih berlaku, atau menambah komponen baru ke tagihan yang sudah dibayar.

export interface RincianTagihan {
  komponen_id: string | null
  nominal:     number
  /**
   * Terisi = baris pembelian (tagihan_item.dibeli_pada, lib/pembelian). Satu komponen boleh
   * dibeli berkali-kali di satu tagihan, jadi baris ini di luar aturan "satu baris per
   * komponen": tidak pernah dibuang, ditimpa nominalnya, dipotong beasiswa, maupun dihitung
   * sebagai komponen yang sudah tercatat.
   */
  dibeli_pada?: string | null
}

export const barisPembelian = (i: { dibeli_pada?: string | null }): boolean => !!i.dibeli_pada

export interface KomponenPaket {
  komponen_id: string
  nominal:     number
}

export interface KomponenIndividu extends KomponenPaket {
  jenis: string
}

/**
 * Komponen tagihan satu siswa: paket kelasnya dengan nominal diganti komponen individu
 * yang komponennya sama, lalu komponen individu yang tidak ada di paket. Satu-satunya
 * aturan gabungan paket + individu, dipakai penerbitan (lib/generateTagihan).
 */
export function gabungKomponenSiswa<K extends KomponenPaket>(paket: K[], individu: K[]): K[] {
  const pengganti = new Map(individu.map(k => [k.komponen_id, k.nominal]))
  const diPaket   = new Set(paket.map(k => k.komponen_id))
  return [
    ...paket.map(k => {
      const nominal = pengganti.get(k.komponen_id)
      return nominal === undefined ? k : { ...k, nominal }
    }),
    ...individu.filter(k => !diPaket.has(k.komponen_id)),
  ]
}

export interface PotonganBeasiswa {
  jenis_potongan: 'persen' | 'nominal'
  persen:         number | null
  nominal:        number | null
  komponen_ids:   Set<string>
}

/**
 * Potongan beasiswa tiap komponen rincian, dan jumlahnya — satu-satunya rumus potongan,
 * dipakai penerbitan (lib/generateTagihan) dan hitung ulang. Potongan berlaku atas komponen
 * yang dicakup program dan memang ada di rincian (komponen pertama dengan komponen_id itu).
 *
 * `total` adalah jumlah apa adanya, dasar total_nominal sejak awal. `perKomponen` dibatasi
 * nominal komponennya (tagihan_item.potongan): kalau batas itu terpakai — potongan tetap
 * yang lebih besar dari komponennya — harga bersih komponen tidak lagi menjumlah ke total,
 * dan tagihan itu dibayar utuh, bukan per komponen (lib/rincianKomponen).
 */
export function potonganPerKomponen(
  rincian: RincianTagihan[],
  beasiswa: PotonganBeasiswa[],
): { perKomponen: number[]; total: number } {
  const perKomponen = rincian.map(() => 0)
  let total = 0
  for (const bs of beasiswa) {
    for (const kid of bs.komponen_ids) {
      const idx = rincian.findIndex(i => i.komponen_id === kid && !barisPembelian(i))
      if (idx < 0) continue
      // Potongan negatif (data lama atau isian yang lolos) akan menaikkan total — dianggap 0
      const potongan = Math.max(0, bs.jenis_potongan === 'persen'
        ? Math.round(rincian[idx].nominal * (bs.persen ?? 0) / 100)
        : (bs.nominal ?? 0))
      perKomponen[idx] += potongan
      total += potongan
    }
  }
  return {
    perKomponen: perKomponen.map((p, i) => Math.min(Math.max(0, p), Math.max(0, rincian[i].nominal))),
    total,
  }
}

// ── Rincian tagihan bulan lalu dari hitung ulang versi lama ─────────────────
// Sebelum 2 Okt 2026, hitung ulang menyentuh tagihan SEMUA bulan, tetapi hanya menulis
// total_nominal: komponen individu dan potongan beasiswa masuk ke total tanpa dicatat di
// tagihan_item. Rinciannya tidak lagi menjumlah ke total, sehingga tagihan itu hanya bisa
// dibayar utuh di halaman bayar wali (lib/rincianKomponen). Tagihan bulan lalu tidak
// dihitung ulang lagi, jadi rinciannya diselaraskan di sini — TOTALNYA TIDAK PERNAH DIUBAH.

/** Total yang ditulis hitung ulang sebelum 2 Okt 2026, ditiru untuk mencari rinciannya */
type CaraLama = { susulanDiPaket: boolean; potongSusulan: boolean }
const CARA_LAMA: CaraLama[] = [
  // Aturan sekarang: komponen individu yang ada di paket mengganti nominalnya (bukan
  // tambahan), dan beasiswa memotong komponen susulan juga
  { susulanDiPaket: false, potongSusulan: true },
  // Aturan sebelum 2 Okt: semua komponen individu yang belum tercatat ditambahkan, dan
  // beasiswa hanya memotong komponen yang sudah tercatat
  { susulanDiPaket: true, potongSusulan: false },
]

/**
 * Baris rincian yang membuat rincian tagihan bulan lalu kembali menjumlah ke totalnya:
 * komponen individu yang hanya masuk total, dan potongan beasiswa per komponen. Hanya
 * dikembalikan kalau hasilnya SAMA PERSIS dengan total yang tersimpan — beasiswa atau
 * komponen individu yang sudah berubah sejak itu membuat tagihan dibiarkan apa adanya
 * (tetap dibayar utuh), bukan ditebak. null = tidak ada yang perlu atau bisa diubah.
 *
 * Hanya untuk tagihan belum_bayar tanpa pembayaran maupun bukti yang menunggu.
 */
export function selaraskanRincianLama<K extends KomponenIndividu>(a: {
  siswaId:        string
  bulan:          number
  tahun:          number
  totalTersimpan: number
  rincian:        (RincianTagihan & { potongan: number })[]
  individu:       K[]
  /** Komponen paket kelas siswa pada tahun ajaran aktif */
  paket:          KomponenPaket[]
  /** Beasiswa yang masih berlaku pada bulan tagihan itu */
  beasiswa:       PotonganBeasiswa[]
  ta:             PeriodeTahunAjaran | null
  riwayat:        RiwayatTagih
}): { susulan: K[]; potongan: number[] } | null {
  if (a.rincian.length === 0) return null
  const bersih = (baris: RincianTagihan[], potongan: number[]) =>
    baris.reduce((s, i, idx) => s + i.nominal - (potongan[idx] ?? 0), 0)
  if (bersih(a.rincian, a.rincian.map(i => i.potongan)) === a.totalTersimpan) return null

  const tercatat = new Set(a.rincian.map(i => i.komponen_id).filter((id): id is string => !!id))
  const diPaket  = new Set(a.paket.map(k => k.komponen_id))
  const belum: K[] = []
  for (const k of a.individu) {
    if (tercatat.has(k.komponen_id)) continue
    if (!komponenDitagihkan(k.jenis, a.bulan, a.tahun, a.ta, a.siswaId, k.komponen_id, a.riwayat)) continue
    tercatat.add(k.komponen_id)
    belum.push(k)
  }

  for (const cara of CARA_LAMA) {
    const susulan = cara.susulanDiPaket ? belum : belum.filter(k => !diPaket.has(k.komponen_id))
    const semua: RincianTagihan[] = [...a.rincian, ...susulan]
    const { perKomponen } = potonganPerKomponen(cara.potongSusulan ? semua : a.rincian, a.beasiswa)
    const potongan = semua.map((_, idx) => perKomponen[idx] ?? 0)
    // NaN dari nominal yang hilang tidak pernah sama dengan total, jadi ikut tertolak
    if (bersih(semua, potongan) === a.totalTersimpan) return { susulan, potongan }
  }
  return null
}

/** Komponen yang hanya ditagih sekali dalam cakupannya (semester / tahun ajaran) */
export const bukanBulanan = (jenis: string): boolean => jenis === 'sekali_bayar' || jenis === 'per_semester'

export interface SusulanLunas {
  /** Total tagihan sesudah komponen susulan; menuliskannya membuat tagihan itu terbuka lagi */
  total: number
  /**
   * Pembayaran yang rincian komponennya harus dicatat LEBIH DULU; null kalau semuanya sudah
   * tercatat. Pembayaran tanpa rincian dibagi menurut isi tagihannya (lib/kasKomponen), jadi
   * tanpa ini uang SPP yang sudah masuk sebagian berpindah ke komponen yang baru ditambahkan.
   */
  kunci: { pembayaran_id: string; alokasi: AlokasiKomponen[] } | null
}

/**
 * Tagihan bulan berjalan yang sudah lunas tetapi siswanya punya komponen individu sekali
 * bayar / per semester yang belum pernah ditagih. null = tidak ada, atau pembayarannya tidak
 * bisa dipastikan menutup komponen yang mana — komponennya menunggu tagihan berikutnya.
 *
 * Pemanggil menulis total ini, lalu memperlakukan tagihannya sebagai tagihan belum lunas:
 * hitungUlangTagihan yang mencatat rinciannya. Urutan itu sengaja — kalau berhenti di
 * tengah, panggilan berikutnya menemukan tagihan belum lunas dan melengkapi rinciannya.
 */
export function susulanTagihanLunas(a: {
  siswaId:        string
  bulan:          number
  tahun:          number
  totalTersimpan: number
  rincian:        (ItemRincian & { komponen_id: string | null; dibeli_pada: string | null })[]
  pembayaran:     { id: string; jumlah: number; alokasi: unknown }[]
  individu:       KomponenIndividu[]
  /** Komponen lengkap tagihan yang terbit lewat bayar di muka; kosong untuk tagihan lain */
  saatTiba:       KomponenIndividu[]
  beasiswa:       PotonganBeasiswa[]
  ta:             PeriodeTahunAjaran | null
  riwayat:        RiwayatTagih
}): SusulanLunas | null {
  const tercatat = new Set(a.rincian.filter(i => !barisPembelian(i)).map(i => i.komponen_id))
  const susulan: KomponenIndividu[] = []
  for (const k of [...a.individu.filter(x => bukanBulanan(x.jenis)), ...a.saatTiba]) {
    if (tercatat.has(k.komponen_id)) continue
    if (!komponenDitagihkan(k.jenis, a.bulan, a.tahun, a.ta, a.siswaId, k.komponen_id, a.riwayat)) continue
    tercatat.add(k.komponen_id)
    susulan.push(k)
  }
  if (susulan.length === 0) return null

  const { perKomponen } = potonganPerKomponen(susulan, a.beasiswa)
  const tambahan = susulan.reduce((s, k, i) => s + k.nominal - perKomponen[i], 0)
  // Tanpa tambahan, tidak ada yang perlu ditagih sekarang — cukup ikut tagihan berikutnya
  if (!Number.isFinite(tambahan) || tambahan <= 0) return null

  // Hanya satu pembayaran tanpa rincian yang bisa dipastikan isinya: sisa tiap komponen
  // sesudah pembayaran lainnya. Dua atau lebih berarti menebak pembagiannya.
  const polos = a.pembayaran.filter(p => !bacaAlokasi(p.alokasi))
  if (polos.length > 1) return null
  let kunci: SusulanLunas['kunci'] = null
  if (polos.length === 1) {
    const lain = rincianKomponen(a.totalTersimpan, a.rincian, a.pembayaran.filter(p => p !== polos[0]))
    if (!lain.perKomponen) return null
    kunci = {
      pembayaran_id: polos[0].id,
      alokasi: lain.komponen.filter(k => k.sisa > 0).map(k => ({
        tagihan_item_id: k.item.id, nama_komponen: k.item.nama_komponen, jumlah: k.sisa,
      })),
    }
  }

  // Semua komponen lama harus benar-benar terbayar: status lunas tanpa pembayarannya akan
  // menagih ulang semuanya begitu tagihannya terbuka
  const akhir = rincianKomponen(a.totalTersimpan, a.rincian, a.pembayaran
    .map(p => p.id === kunci?.pembayaran_id ? { ...p, alokasi: kunci.alokasi } : p))
  if (!akhir.perKomponen || akhir.komponen.some(k => k.sisa > 0)) return null

  return { total: a.totalTersimpan + tambahan, kunci }
}

/** Tagihan yang boleh dihitung ulang: bulan berjalan dan belum lunas */
export const bolehDihitungUlang = (
  t: { bulan: number; tahun: number; status: string }, bulanIni: number, tahunIni: number,
): boolean => t.bulan === bulanIni && t.tahun === tahunIni && t.status !== 'lunas'

export interface HasilHitungUlang<K extends KomponenIndividu> {
  /**
   * Komponen individu yang belum ada di rincian dan boleh ditagih bulan ini — yang rutin
   * hanya kalau tidak ada di paket kelas siswa. Wajib dicatat ke tagihan_item: `total` sudah memuatnya, dan
   * komponen yang hanya masuk total tanpa rincian akan ditagihkan lagi bulan depan.
   */
  susulan: K[]
  /** Total sesudah susulan dan potongan beasiswa; null = total yang tersimpan jangan diubah */
  total:   number | null
  /** Nominal yang seharusnya untuk tiap baris `rincian`, urutan yang sama (tagihan_item.nominal) */
  nominal: number[]
  /** Potongan per komponen untuk `[...rincian, ...susulan]`, urutan yang sama (tagihan_item.potongan); baris `buang` bernilai 0 */
  potongan: number[]
  /** Indeks baris `rincian` yang harus dihapus: komponen dobel, atau yang tidak lagi ada di paket maupun komponen individu */
  buang: number[]
}

export function hitungUlangTagihan<K extends KomponenIndividu>(a: {
  siswaId:        string
  bulan:          number
  tahun:          number
  totalTersimpan: number
  /** `dibeli_pada` WAJIB ikut dimuat: tanpanya baris pembelian dirapikan seperti komponen paket */
  rincian:        (RincianTagihan & { potongan: number; dibeli_pada: string | null })[]
  /** Indeks baris `rincian` yang sudah dibayar penuh (komponenTerbayarPenuh) — nominal dan potongannya tidak diubah */
  terbayar:       ReadonlySet<number>
  individu:       K[]
  /** Komponen lengkap tagihan yang terbit lewat bayar di muka; kosong untuk tagihan lain */
  saatTiba:       K[]
  /** Komponen paket kelas siswa pada tahun ajaran aktif — WAJIB lengkap: komponen individu rutin yang ada di sini dianggap pengganti nominal, bukan tambahan */
  paket:          KomponenPaket[]
  beasiswa:       PotonganBeasiswa[]
  ta:             PeriodeTahunAjaran | null
  riwayat:        RiwayatTagih
  /**
   * Boleh membuang baris rincian — HANYA untuk tagihan yang belum punya pembayaran maupun
   * bukti yang menunggu verifikasi: pembayaran per komponen menunjuk ke baris rincian
   * (pembayaran.alokasi.tagihan_item_id), jadi baris yang sudah dibayari tidak boleh hilang.
   */
  rapikan:        boolean
}): HasilHitungUlang<K> {
  // Nominal rincian mengikuti keadaan hari ini: komponen individu siswa (pengganti), lalu
  // paket kelasnya. Komponen yang tidak ada di keduanya tetap seperti tercatat.
  const pengganti    = new Map(a.individu.map(k => [k.komponen_id, k.nominal]))
  const nominalPaket = new Map(a.paket.map(k => [k.komponen_id, k.nominal]))
  const rincian: RincianTagihan[] = a.rincian.map((i, idx) => {
    if (!i.komponen_id || a.terbayar.has(idx) || barisPembelian(i)) return i
    const nominal = pengganti.get(i.komponen_id) ?? nominalPaket.get(i.komponen_id)
    return nominal === undefined ? i : { ...i, nominal }
  })

  // Rincian dirapikan menjadi paket + komponen individu hari ini (diputuskan 20 Okt 2026):
  // komponen yang tercatat dua kali disisakan yang pertama — sisa penerbitan lama yang
  // menjumlahkan paket dan individu — dan komponen yang sudah dikeluarkan dari paket
  // serta tidak di-assign ke siswa ini dibuang. Tanpa paket kelas, tidak ada acuan:
  // tidak ada yang dibuang.
  const buang = new Set<number>()
  if (a.rapikan && a.paket.length > 0) {
    const sudahAda = new Set<string>()
    rincian.forEach((i, idx) => {
      if (!i.komponen_id || barisPembelian(i)) return
      if (sudahAda.has(i.komponen_id) || (!pengganti.has(i.komponen_id) && !nominalPaket.has(i.komponen_id))) buang.add(idx)
      else sudahAda.add(i.komponen_id)
    })
  }
  const tetap = rincian.filter((_, idx) => !buang.has(idx))

  const tercatat = new Set(tetap.filter(i => !barisPembelian(i)).map(i => i.komponen_id).filter((id): id is string => !!id))
  const susulan: K[] = []
  for (const k of a.individu) {
    if (tercatat.has(k.komponen_id)) continue
    // Pengganti nominal komponen paket yang rutin hanya mengganti: komponen yang baru
    // dimasukkan ke paket sesudah tagihan terbit tidak boleh muncul hanya untuk siswa yang
    // punya pengganti. Yang sekali bayar / per semester ditagih sekarang — ia memang
    // di-assign ke siswa ini, dan tanpa itu tetap ditagih pada tagihan berikutnya.
    if (nominalPaket.has(k.komponen_id) && !bukanBulanan(k.jenis)) continue
    if (!komponenDitagihkan(k.jenis, a.bulan, a.tahun, a.ta, a.siswaId, k.komponen_id, a.riwayat)) continue
    tercatat.add(k.komponen_id)
    susulan.push(k)
  }
  for (const k of a.saatTiba) {
    if (tercatat.has(k.komponen_id)) continue
    if (!komponenDitagihkan(k.jenis, a.bulan, a.tahun, a.ta, a.siswaId, k.komponen_id, a.riwayat)) continue
    tercatat.add(k.komponen_id)
    susulan.push(k)
  }

  // Baris yang dibuang tidak ikut dihitung sama sekali — bukan dinolkan: potongan nominal
  // tetap atas komponen bernilai nol tetap mengurangi total
  const semua: RincianTagihan[] = [...tetap, ...susulan]
  const dasar = semua.reduce((s, i) => s + i.nominal, 0)

  // Potongan beasiswa hanya berlaku atas komponen yang ditagihkan pada tagihan ini dan
  // belum dibayar penuh; yang sudah dibayar memakai potongan yang tercatat saat dibayar
  const tetapIdx   = rincian.map((_, idx) => idx).filter(idx => !buang.has(idx))
  const idTerbayar = new Set(tetapIdx.filter(idx => a.terbayar.has(idx)).map(idx => rincian[idx].komponen_id))
  const potongan   = potonganPerKomponen(semua, idTerbayar.size === 0 ? a.beasiswa : a.beasiswa.map(b => ({
    ...b, komponen_ids: new Set([...b.komponen_ids].filter(id => !idTerbayar.has(id))),
  })))
  let potonganTerbayar = 0
  tetapIdx.forEach((idx, posisi) => {
    if (!a.terbayar.has(idx)) return
    potongan.perKomponen[posisi] = a.rincian[idx].potongan
    potonganTerbayar += a.rincian[idx].potongan
  })

  const total = Math.max(0, dasar - potongan.total - potonganTerbayar)

  // Satu nominal yang hilang membuat seluruh hitungan NaN, dan menulisnya mengosongkan
  // total_nominal (JSON.stringify(NaN) → null) sehingga nilai aslinya hilang
  if (!Number.isFinite(total)) return { susulan: [], total: null, nominal: [], potongan: [], buang: [] }

  // Rincian kosong bukan bukti tagihannya memang nol — bisa jadi rinciannya yang belum
  // ada. Menimpa nominal yang sudah terbit dengan nol menghapus angka yang kuitansinya
  // mungkin sudah dipegang orang tua.
  if (semua.length === 0 && total === 0 && a.totalTersimpan > 0) return { susulan, total: null, nominal: [], potongan: [], buang: [] }

  // Potongan dikembalikan ke urutan `rincian` asli, lalu susulan
  let j = 0
  const potonganRincian = rincian.map((_, idx) => buang.has(idx) ? 0 : potongan.perKomponen[j++])
  return {
    susulan, total,
    nominal:  rincian.map(i => i.nominal),
    potongan: [...potonganRincian, ...potongan.perKomponen.slice(tetap.length)],
    buang:    [...buang],
  }
}
