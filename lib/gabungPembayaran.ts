import { BULAN_PANJANG as BULAN } from './formatLaporan'
import { tanggalWIB } from './rincianKomponen'

// Tabel halaman Pembayaran (keputusan user 4 Des 2026): pembayaran satu siswa pada hari
// yang sama (tanggal WIB) dengan metode yang sama tampil sebagai SATU baris, walaupun
// dicatat dua kali. Beda hari atau beda metode tetap baris sendiri.
//
// Di database tetap satu pembayaran per tagihan — status Lunas/Cicilan, "Pembayaran ke-",
// dan Edit Pembayaran bekerja per tagihan. Yang digabung hanya tampilannya.

const BULAN_SINGKAT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export interface Periode {
  bulan: number
  tahun: number
}

/** Satu pembayaran (satu tagihan) di dalam baris gabungan */
export interface BagianGabung extends Periode {
  siswaId:   string
  /** tanggal_bayar, ISO */
  tanggal:   string
  metode:    string | null
  tagihanId: string
  /** Urutan di antara seluruh pembayaran tagihannya */
  ke:        number
  /** Pembayaran ini yang terakhir untuk tagihannya, dan tagihannya lunas */
  lunas:     boolean
}

const indeks = (p: Periode): number => p.tahun * 12 + p.bulan

/** Siswa + hari bayar WIB + metode */
export const kunciGabung = (b: Pick<BagianGabung, 'siswaId' | 'tanggal' | 'metode'>): string =>
  `${b.siswaId}|${tanggalWIB(new Date(b.tanggal))}|${b.metode ?? ''}`

/**
 * Kelompok-kelompok menurut kunciGabung, dalam urutan kemunculan pertamanya. Isi tiap
 * kelompok diurutkan bulan tagihan terlama dulu, lalu urutan pembayarannya.
 */
export function gabungPerHari<T extends BagianGabung>(bagian: T[]): T[][] {
  const per = new Map<string, T[]>()
  for (const b of bagian) {
    const k = kunciGabung(b)
    per.set(k, [...(per.get(k) ?? []), b])
  }
  return [...per.values()].map(g => [...g].sort((a, b) => indeks(a) - indeks(b) || a.ke - b.ke))
}

/** "November, Desember 2026" · "Desember 2026, Januari 2027" — bulan kembar disebut sekali */
export function labelBulanTagihan(periode: Periode[]): string {
  const unik = [...new Map(periode.map(p => [indeks(p), p])).values()].sort((a, b) => indeks(a) - indeks(b))
  const perTahun: { tahun: number; bulan: number[] }[] = []
  for (const p of unik) {
    const akhir = perTahun[perTahun.length - 1]
    if (akhir?.tahun === p.tahun) akhir.bulan.push(p.bulan)
    else perTahun.push({ tahun: p.tahun, bulan: [p.bulan] })
  }
  return perTahun.map(t => `${t.bulan.map(b => BULAN[b]).join(', ')} ${t.tahun}`).join(', ')
}

/**
 * Baris di bawah bulan tagihan. Urutannya sama untuk semua bulan: "Pembayaran ke-1".
 * Berbeda: "Nov ke-2 · Des ke-1". Satu tagihan dibayar dua kali hari itu: "ke-1, 2".
 */
export function labelUrutan(bagian: Pick<BagianGabung, 'tagihanId' | 'bulan' | 'tahun' | 'ke'>[]): string {
  const per = new Map<string, { periode: Periode; ke: number[] }>()
  for (const b of bagian) {
    const isi = per.get(b.tagihanId) ?? { periode: { bulan: b.bulan, tahun: b.tahun }, ke: [] }
    isi.ke.push(b.ke)
    per.set(b.tagihanId, isi)
  }
  const daftar = [...per.values()]
    .map(d => ({ ...d, ke: [...d.ke].sort((a, b) => a - b) }))
    .sort((a, b) => indeks(a.periode) - indeks(b.periode))
  const teksKe = (ke: number[]): string => `ke-${ke.join(', ')}`
  const sama = daftar.every(d => teksKe(d.ke) === teksKe(daftar[0].ke))
  if (daftar.length === 1 || (sama && daftar[0].ke.length === 1)) return `Pembayaran ${teksKe(daftar[0].ke)}`
  const tahunBeda = new Set(daftar.map(d => d.periode.tahun)).size > 1
  return daftar
    .map(d => `${BULAN_SINGKAT[d.periode.bulan]}${tahunBeda ? ` ${d.periode.tahun}` : ''} ${teksKe(d.ke)}`)
    .join(' · ')
}

/** Lunas hanya kalau setiap tagihan di baris itu lunas oleh pembayaran terakhirnya di sini */
export function statusGabung(bagian: Pick<BagianGabung, 'tagihanId' | 'ke' | 'lunas'>[]): 'lunas' | 'cicilan' {
  const terakhir = new Map<string, Pick<BagianGabung, 'ke' | 'lunas'>>()
  for (const b of bagian) {
    const ada = terakhir.get(b.tagihanId)
    if (!ada || b.ke > ada.ke) terakhir.set(b.tagihanId, b)
  }
  return [...terakhir.values()].every(b => b.lunas) ? 'lunas' : 'cicilan'
}
