import { kunciGabung } from './gabungPembayaran'
import { periodeDariISO, periodeIndex } from './komponenTagihan'
import { tanggalWIB, type KolomPembayaran, type PembayaranDasar, type TagihanDasar } from './metrikLaporan'

// Waktu yang dibaca filter periode Laporan (masukan bendahara, keputusan user 7 Des 2026).
// Filter menjawab dua pertanyaan yang berbeda:
//
// - ARUS UANG — Total pemasukan = uang yang masuk pada periode itu menurut TANGGAL BAYAR,
//   untuk tagihan bulan apa pun. Batas bulannya sama persis dengan halaman Pembayaran
//   (lib/periodePembayaran.rentangBayar), jadi angkanya sama.
// - POSISI — tunggakan, belum jatuh tempo, pelunasan, komposisi status, komponen belum
//   dibayar, dan per jenjang/kelas/siswa dibaca PER AKHIR PERIODE: semua tagihan tahun
//   ajaran itu sampai bulan terakhir periode, dengan pembayaran sampai tanggal itu.
//   Periode yang masih berjalan dibaca per hari ini. Laporan Oktober yang dibuka bulan
//   Desember tetap menunjukkan keadaan 31 Oktober.
//
// Tidak mengikuti aturan ini: grafik Tagihan vs realisasi (per bulan tagihan) dan Umur
// tunggakan (selalu hari ini).

export interface BulanTahun { bulan: number; tahun: number }

/** Batas tanggal bayar menurut jam browser (WIB untuk sekolah): `dari` ikut, `sebelum` tidak */
export interface RentangPeriode { dari: Date; sebelum: Date }

export interface WaktuPosisi {
  /** Saat posisi dibaca: akhir hari terakhir periode, atau sekarang */
  pada:    Date
  /** Periode sudah berakhir — pembayaran sesudahnya tidak dihitung */
  selesai: boolean
}

export interface PosisiPeriode {
  rentang: RentangPeriode
  waktu:   WaktuPosisi
  /** Bulan tagihan yang ikut posisi: awal tahun ajaran sampai bulan terakhir periode */
  dalam:   (t: BulanTahun) => boolean
}

const indeks = (m: BulanTahun) => periodeIndex(m.bulan, m.tahun)
/** Bulan kalender WIB dari suatu waktu, sebagai periodeIndex */
const bulanWIB = (d: Date): number => {
  const [tahun, bulan] = tanggalWIB(d).split('-').map(Number)
  return periodeIndex(bulan, tahun)
}

/** Tanggal 1 sampai akhir bulan terakhir — sama dengan rentangBayar halaman Pembayaran */
export function rentangPeriode(bulan: BulanTahun[], sekarang: Date): RentangPeriode {
  const urut = [...bulan].sort((a, b) => indeks(a) - indeks(b))
  const awal  = urut[0] ?? { bulan: sekarang.getMonth() + 1, tahun: sekarang.getFullYear() }
  const akhir = urut[urut.length - 1] ?? awal
  return { dari: new Date(awal.tahun, awal.bulan - 1, 1), sebelum: new Date(akhir.tahun, akhir.bulan, 1) }
}

export function waktuPosisi(rentang: RentangPeriode, sekarang: Date): WaktuPosisi {
  const selesai = rentang.sebelum.getTime() <= sekarang.getTime()
  return { selesai, pada: selesai ? new Date(rentang.sebelum.getTime() - 1) : sekarang }
}

/**
 * `awalTahunAjaran` = tanggal_mulai tahun ajaran terpilih; null (sekolah tanpa tahun ajaran)
 * = tanpa batas bawah. Bulan sebelum tahun ajaran dihitung terpisah sebagai "Tunggakan
 * tahun ajaran sebelumnya" (tunggakanTahunSebelumnya).
 */
export function posisiPeriode(bulan: BulanTahun[], awalTahunAjaran: string | null, sekarang: Date): PosisiPeriode {
  const rentang = rentangPeriode(bulan, sekarang)
  const bawah   = awalTahunAjaran ? periodeDariISO(awalTahunAjaran) : -Infinity
  const atas    = Math.max(...bulan.map(indeks), -Infinity)
  return {
    rentang,
    waktu: waktuPosisi(rentang, sekarang),
    dalam: t => indeks(t) >= bawah && indeks(t) <= atas,
  }
}

/**
 * Tagihan seperti keadaannya pada `waktu.pada`: bulan yang sudah tiba saat itu, terbayar
 * dan status dari pembayaran sampai saat itu saja. Tagihan yang tidak menerima pembayaran
 * sesudahnya tidak berubah, termasuk yang lunas tanpa catatan pembayaran. Untuk periode
 * yang masih berjalan hanya bulannya yang disaring.
 */
export function posisiPada<T extends TagihanDasar & KolomPembayaran>(
  rows: T[], pembayaran: PembayaranDasar[], waktu: WaktuPosisi,
): T[] {
  const bulanPada = bulanWIB(waktu.pada)
  const sampai    = rows.filter(t => periodeIndex(t.bulan, t.tahun) <= bulanPada)
  if (!waktu.selesai) return sampai

  const batas = waktu.pada.getTime()
  const per   = new Map<string, { terbayar: number; bayar_terakhir: string | null; sesudah: boolean }>()
  for (const p of pembayaran) {
    const x = per.get(p.tagihan_id) ?? { terbayar: 0, bayar_terakhir: null, sesudah: false }
    const t = new Date(p.tanggal_bayar).getTime()
    if (t > batas) {
      x.sesudah = true
    } else {
      x.terbayar += p.jumlah
      if (!x.bayar_terakhir || t > new Date(x.bayar_terakhir).getTime()) x.bayar_terakhir = p.tanggal_bayar
    }
    per.set(p.tagihan_id, x)
  }

  return sampai.map(t => {
    const x = per.get(t.id)
    if (!x?.sesudah) return t
    const status = t.total_nominal > 0 && x.terbayar >= t.total_nominal ? 'lunas' : x.terbayar > 0 ? 'cicilan' : 'belum_bayar'
    return { ...t, terbayar: x.terbayar, bayar_terakhir: x.bayar_terakhir, status: status as T['status'] }
  })
}

/** "31 Oktober 2026" untuk periode yang sudah berakhir; null = posisi hari ini */
export const labelPosisi = (waktu: WaktuPosisi): string | null => (waktu.selesai
  ? waktu.pada.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })
  : null)

/** Baris posisi satu level (sekolah, jenjang, kelas, siswa) */
export const susunPosisi = <T extends TagihanDasar & KolomPembayaran>(
  rows: T[], pembayaran: PembayaranDasar[], posisi: PosisiPeriode,
): T[] => posisiPada(rows.filter(posisi.dalam), pembayaran, posisi.waktu)

/** Pembayaran yang dimiliki Laporan, lengkap untuk kunci baris tabel Pembayaran */
export interface PembayaranPemasukan extends PembayaranDasar {
  metode:  string | null
  alokasi: unknown
}

export interface PemasukanPeriode {
  total:     number
  /** Baris tabel Pembayaran: satu siswa, satu hari WIB, satu metode */
  transaksi: number
  /** Bagian `total` untuk bulan tagihan yang belum tiba pada saat posisi dibaca */
  diMuka:    number
}

/**
 * Uang yang masuk pada rentang itu, untuk tagihan di `tagihan` (tagihan level yang
 * dilihat, termasuk bulan yang dibayar di muka). Pembayaran yang tagihannya tidak ada
 * tidak dihitung — sama dengan halaman Pembayaran.
 *
 * `bagian` = unduhan per komponen: hanya bagian uang yang jatuh ke komponen terpilih;
 * transaksinya dihitung kalau bagiannya lebih dari nol.
 */
export function pemasukanPeriode<P extends PembayaranPemasukan, T extends BulanTahun & { siswa_id: string }>(
  pembayaran: P[],
  tagihan:    Map<string, T>,
  rentang:    RentangPeriode,
  waktu:      WaktuPosisi,
  bagian:     (p: P, t: T) => number = p => p.jumlah,
): PemasukanPeriode {
  const dari = rentang.dari.getTime(), sebelum = rentang.sebelum.getTime()
  const bulanPada = bulanWIB(waktu.pada)
  const baris = new Set<string>()
  let total = 0, diMuka = 0
  for (const p of pembayaran) {
    const waktuBayar = new Date(p.tanggal_bayar).getTime()
    if (waktuBayar < dari || waktuBayar >= sebelum) continue
    const t = tagihan.get(p.tagihan_id)
    if (!t) continue
    const jumlah = bagian(p, t)
    if (jumlah <= 0) continue
    total += jumlah
    if (indeks(t) > bulanPada) diMuka += jumlah
    baris.add(kunciGabung({ siswaId: t.siswa_id, tanggal: p.tanggal_bayar, metode: p.metode }))
  }
  return { total, transaksi: baris.size, diMuka }
}
