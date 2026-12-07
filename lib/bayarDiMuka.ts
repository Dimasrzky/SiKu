import { gabungKomponenSiswa, type KomponenIndividu } from './hitungUlangTagihan'
import type { KolomPembayaran, TagihanDasar } from './metrikLaporan'
import type { MetodeBayar } from './metodeBayar'
import type { PilihanBayar } from './rincianKomponen'
import type { TagihanBayar } from './tagihanTertagih'

// Bayar di muka: wali membayar komponen bulanan untuk bulan yang belum tiba, sampai akhir
// tahun ajaran aktif (masukan sekolah, keputusan user 1 Des 2026). Bulannya bebas, tidak
// harus berurutan, dan boleh dibayar sebagian.
//
// Aturannya:
// - Tagihan bulan depan TIDAK diterbitkan untuk semua siswa. Ia dibuat server bersama
//   pembayarannya, hanya untuk siswa dan bulan yang menerima uang, berisi komponen bulanan
//   siswa itu sesudah potongan yang masih berlaku pada bulan itu.
// - Sisa bulan yang belum tiba (belumTiba, lib/metrikLaporan) tidak ditagih: bukan tunggakan,
//   tidak masuk pengingat maupun halaman bayar wali. Ia tetap bisa dibayar lewat Catat
//   Pembayaran, dan mulai ditagih saat bulannya tiba.
// - Saat bulannya tiba, komponen lain yang memang ditagihkan bulan itu ditambahkan ke
//   tagihannya (komponenSaatTiba) — penerbitan bulanan melewati siswa yang tagihannya sudah
//   ada. Komponen yang sudah dibayar penuh tidak berubah (lib/hitungUlangTagihan).
// - Laporan: uangnya masuk Total pemasukan dan rincian "Dibayar di muka", tetapi tidak
//   memengaruhi pelunasan, tunggakan, maupun status siswa sebelum bulannya tiba. Kas dan
//   riwayat mengikuti tanggal bayar.
// - Salah catat dibatalkan per bulan, hanya sebelum bulannya tiba.
//
// Berkas ini dipakai browser dan server — jangan mengimpor apa pun yang khusus server.

/** Awalan id tagihan bulan depan yang belum ada di database, mis. `baru:2027-3` */
const AWALAN_BARU = 'baru:'

export const idTagihanBaru = (b: { bulan: number; tahun: number }): string => `${AWALAN_BARU}${b.tahun}-${b.bulan}`
export const tagihanBelumAda = (id: string): boolean => id.startsWith(AWALAN_BARU)

export interface PembayaranDiMuka {
  id:            string
  jumlah:        number
  metode:        string
  tanggal_bayar: string
  /** Pembayaran online / bukti transfer dari wali tidak bisa dibatalkan dari sini */
  bisaBatal:     boolean
}

/**
 * Satu bulan yang belum tiba, sebentuk dengan tagihan biasa supaya memakai aturan pilih dan
 * bagi yang sama (lib/rincianKomponen). Yang belum punya tagihan ber-id idTagihanBaru dan
 * id rinciannya adalah komponen_id.
 */
export interface BulanDiMuka extends TagihanBayar {
  pembayaran: PembayaranDiMuka[]
}

export interface DataDiMuka {
  bulan:      BulanDiMuka[]
  /** Kelas siswa belum masuk paket, jadi bulan yang belum punya tagihan tidak bisa dibayar */
  tanpaPaket: boolean
}

export interface SimpanDiMuka {
  siswa_id: string
  /** Semua yang dicentang, termasuk tagihan yang sudah terbit */
  pilihan:  PilihanBayar[]
  /** Jumlah sisa semua yang dicentang, seperti yang dilihat — ditolak kalau sudah berubah */
  batas:    number
  jumlah:   number
  /** 'YYYY-MM-DD' */
  tanggal:  string
  metode:   MetodeBayar
  catatan:  string
}

// ── Saat bulannya tiba ───────────────────────────────────────────────────────

/** Tagihan dibuat sebelum bulannya mulai (kalender WIB), jadi terbit lewat bayar di muka */
export function terbitDiMuka(t: { bulan: number; tahun: number; created_at: string | null }): boolean {
  if (!t.created_at) return false
  const awalBulan = Date.UTC(t.tahun, t.bulan - 1, 1) - 7 * 3_600_000
  return new Date(t.created_at).getTime() < awalBulan
}

/**
 * Komponen yang seharusnya ada di tagihan bulan berjalan yang terbit lewat bayar di muka:
 * paket kelas hari ini dengan pengganti nominal, ditambah komponen individu — sama dengan
 * penerbitan biasa. Kosong untuk tagihan lain, yang sudah lengkap saat terbit.
 */
export const komponenSaatTiba = <K extends KomponenIndividu>(
  t: { bulan: number; tahun: number; created_at: string | null }, paket: K[], individu: K[],
): K[] => (terbitDiMuka(t) ? gabungKomponenSiswa(paket, individu) : [])

// ── Laporan ──────────────────────────────────────────────────────────────────

export interface RingkasDiMuka {
  total: number
  siswa: number
  /** Bulan yang dibayar, terdekat dulu */
  bulan: { bulan: number; tahun: number; total: number; siswa: number }[]
}

/** `rows` = tagihan bulan yang belum tiba (useDataLaporan `diMuka`), sudah disaring periodenya */
export function ringkasDiMuka(rows: (Pick<TagihanDasar, 'siswa_id' | 'bulan' | 'tahun'> & Pick<KolomPembayaran, 'terbayar'>)[]): RingkasDiMuka {
  const siswa    = new Set<string>()
  const perBulan = new Map<number, { bulan: number; tahun: number; total: number; siswa: Set<string> }>()
  let total = 0
  for (const t of rows) {
    if (t.terbayar <= 0) continue
    const kunci = t.tahun * 12 + t.bulan
    const b = perBulan.get(kunci) ?? { bulan: t.bulan, tahun: t.tahun, total: 0, siswa: new Set<string>() }
    b.total += t.terbayar
    b.siswa.add(t.siswa_id)
    perBulan.set(kunci, b)
    siswa.add(t.siswa_id)
    total += t.terbayar
  }
  return {
    total, siswa: siswa.size,
    bulan: [...perBulan].sort((a, b) => a[0] - b[0]).map(([, b]) => ({ ...b, siswa: b.siswa.size })),
  }
}
