import { BULAN_PANJANG } from './formatLaporan'
import { periodeIndex } from './komponenTagihan'
import type { TahunAjaranLaporan } from './useDataLaporan'
import { opsiPeriode } from './useFilterLaporan'

// Periode halaman Pembayaran (keputusan user 2 Des 2026). Dasarnya TANGGAL BAYAR, bukan
// bulan tagihan seperti filter Laporan: SPP Januari yang dibayar 15 September masuk
// September. Bulan selalu penuh (tanggal 1 sampai akhir bulan) menurut jam browser, sama
// dengan ekspor transaksi Laporan. Bawaannya bulan berjalan.

export interface BulanTahun { bulan: number; tahun: number }

export interface PeriodeBayar {
  /** Nilai di URL (?periode=): 'tahun' | 'ganjil' | 'genap' | 'semua' | 'YYYY-MM' */
  value:      string
  label:      string
  /** Untuk kalimat, mis. "Belum ada pembayaran pada Agustus 2026" */
  keterangan: string
  /** Berurutan; null = semua waktu, termasuk pembayaran di luar tahun ajaran mana pun */
  bulan:      BulanTahun[] | null
}

export const SEMUA_WAKTU: PeriodeBayar = { value: 'semua', label: 'Semua waktu', keterangan: 'semua waktu', bulan: null }

const labelBulan = (m: BulanTahun) => `${BULAN_PANJANG[m.bulan]} ${m.tahun}`
const indeks     = (m: BulanTahun) => periodeIndex(m.bulan, m.tahun)
const bulanDari  = (d: Date): BulanTahun => ({ bulan: d.getMonth() + 1, tahun: d.getFullYear() })

const satuBulan = (m: BulanTahun): PeriodeBayar => ({
  value: `${m.tahun}-${String(m.bulan).padStart(2, '0')}`, label: labelBulan(m), keterangan: labelBulan(m), bulan: [m],
})

export const periodeBulanIni = (sekarang: Date): PeriodeBayar => satuBulan(bulanDari(sekarang))

/**
 * Pilihan periode satu tahun ajaran, sama dengan Laporan ditambah "Semua waktu".
 * `utama` = tahun ajaran bawaan (atau belum ada tahun ajaran): bulan berjalan selalu
 * tersedia walau di luar rentangnya, karena itulah periode bawaan halaman.
 */
export function pilihanPeriodeBayar(ta: TahunAjaranLaporan | null, utama: boolean, sekarang: Date): PeriodeBayar[] {
  const opsi  = ta ? opsiPeriode(ta, sekarang) : []
  const bulan = opsi.filter(o => /^\d/.test(o.value)).map(o => satuBulan(o.months[0]))
  const kini  = periodeBulanIni(sekarang)

  // Tahun ajaran lama bisa belum punya tanggal semester
  const lengkap = (v: string) => !!ta && (
    v === 'ganjil' ? !!ta.semester_ganjil_mulai && !!ta.semester_ganjil_selesai
      : v === 'genap' ? !!ta.semester_genap_mulai && !!ta.semester_genap_selesai
        : true)
  const rentang = opsi
    .filter(o => !/^\d/.test(o.value) && lengkap(o.value) && o.months.length > 0)
    .map((o): PeriodeBayar => ({
      value: o.value, label: o.label, bulan: o.months,
      keterangan: o.value === 'tahun' ? `tahun ajaran ${o.sublabel}` : `${o.label.toLowerCase()} ${o.sublabel}`,
    }))

  return [
    ...rentang,
    SEMUA_WAKTU,
    ...(utama && !bulan.some(b => b.value === kini.value) ? [kini] : []),
    ...bulan,
  ]
}

/** Tanggal 1 pukul 00.00 jam browser (WIB untuk sekolah); bulan 13 = Januari tahun berikutnya */
const awalBulan = (m: BulanTahun) => new Date(m.tahun, m.bulan - 1, 1).toISOString()

/** Batas tanggal bayar: `dari` ikut, `sebelum` tidak. null = tanpa batas. */
export function rentangBayar(p: PeriodeBayar): { dari: string | null; sebelum: string | null } {
  if (!p.bulan || p.bulan.length === 0) return { dari: null, sebelum: null }
  const akhir = p.bulan[p.bulan.length - 1]
  return { dari: awalBulan(p.bulan[0]), sebelum: awalBulan({ bulan: akhir.bulan + 1, tahun: akhir.tahun }) }
}

/** Bulan sebelum periode satu bulan, pembanding kartu Tren; null untuk periode lebih panjang */
export function bulanPembanding(p: PeriodeBayar): PeriodeBayar | null {
  if (p.bulan?.length !== 1) return null
  const [{ bulan, tahun }] = p.bulan
  return satuBulan(bulan === 1 ? { bulan: 12, tahun: tahun - 1 } : { bulan: bulan - 1, tahun })
}

/** Periode yang memuat hari ini ikut menampilkan bukti transfer yang menunggu verifikasi */
export const memuatHariIni = (p: PeriodeBayar, sekarang: Date): boolean =>
  !p.bulan || p.bulan.some(m => indeks(m) === indeks(bulanDari(sekarang)))

export interface RingkasBulanan {
  rataRata:    number
  jumlahBulan: number
  /** Bulan pertama dan terakhir yang dirata-rata; null kalau belum ada yang berjalan */
  awal:        BulanTahun | null
  akhir:       BulanTahun | null
  /** null kalau belum ada pemasukan */
  tertinggi:   (BulanTahun & { jumlah: number }) | null
}

/**
 * Rata-rata pemasukan per bulan. Bulan yang belum tiba tidak ikut, baik uangnya maupun
 * pembaginya. Semua waktu dihitung sejak bulan pembayaran pertama.
 */
export function ringkasBulanan(
  pembayaran: { jumlah: number; tanggal_bayar: string }[], p: PeriodeBayar, sekarang: Date,
): RingkasBulanan {
  const kini = indeks(bulanDari(sekarang))
  const perBulan = new Map<number, number>()
  for (const b of pembayaran) {
    const i = indeks(bulanDari(new Date(b.tanggal_bayar)))
    if (i <= kini) perBulan.set(i, (perBulan.get(i) ?? 0) + b.jumlah)
  }

  const mulai   = p.bulan ? Math.min(...p.bulan.map(indeks)) : Math.min(...perBulan.keys())
  const selesai = Math.min(kini, p.bulan ? Math.max(...p.bulan.map(indeks)) : kini)
  if (!Number.isFinite(mulai) || mulai > selesai) return { rataRata: 0, jumlahBulan: 0, awal: null, akhir: null, tertinggi: null }

  const jumlahBulan = selesai - mulai + 1
  const total       = [...perBulan.values()].reduce((s, n) => s + n, 0)
  // Nominal sama: yang terbaru
  const [iTinggi, nTinggi] = [...perBulan].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0]
  return {
    rataRata: Math.round(total / jumlahBulan), jumlahBulan,
    awal: dariIndeks(mulai), akhir: dariIndeks(selesai),
    tertinggi: nTinggi > 0 ? { ...dariIndeks(iTinggi), jumlah: nTinggi } : null,
  }
}

/** Kebalikan periodeIndex (tahun * 12 + bulan, bulan 1–12) */
function dariIndeks(i: number): BulanTahun {
  const tahun = Math.floor((i - 1) / 12)
  return { bulan: i - tahun * 12, tahun }
}

/** "Juli–Desember 2026", "Juli 2025–Desember 2026", atau "Juli 2026" */
export function labelRentangBulan(awal: BulanTahun, akhir: BulanTahun): string {
  if (indeks(awal) === indeks(akhir)) return labelBulan(awal)
  return awal.tahun === akhir.tahun
    ? `${BULAN_PANJANG[awal.bulan]}–${labelBulan(akhir)}`
    : `${labelBulan(awal)}–${labelBulan(akhir)}`
}
