import { BULAN_PANJANG } from './formatLaporan'
import { periodeIndex } from './komponenTagihan'
import { tanggalWIB } from './rincianKomponen'

// Masa berlaku potongan (beasiswa_siswa) — keputusan user 2 Des 2026: potongan berlaku untuk
// RENTANG BULAN TAGIHAN, misalnya "SPP Juli – September 2026" untuk siswa pindahan. Tagihan
// dipotong kalau bulan tagihannya ada di rentang itu, kapan pun tagihannya terbit atau
// dihitung ulang. Sebelumnya patokannya "hari ini", sehingga potongan untuk bulan-bulan lalu
// harus dibuat masih berlaku dan ikut memotong bulan berjalan dan bulan depan.
//
// - berlaku_mulai  null = sejak awal (data lama, Program Beasiswa); diisi tanggal 1 bulannya.
// - berlaku_sampai null = tanpa batas; form Potongan personal mengisi hari terakhir bulannya.
//   Data lama boleh bertanggal di tengah bulan: bulan itu tetap ikut dipotong.
//
// Satu-satunya tempat aturan ini ditulis. Dipakai browser dan server.

export interface MasaPotongan {
  berlaku_mulai:  string | null
  berlaku_sampai: string | null
}

/** Kolom yang perlu ikut dibaca bersama baris beasiswa_siswa */
export const KOLOM_MASA = 'berlaku_mulai, berlaku_sampai'

const dua = (n: number): string => String(n).padStart(2, '0')

/** 'YYYY-MM-01' */
export const awalBulan = (bulan: number, tahun: number): string => `${tahun}-${dua(bulan)}-01`

/** Hari terakhir bulan itu, 'YYYY-MM-DD' */
export const akhirBulan = (bulan: number, tahun: number): string =>
  `${tahun}-${dua(bulan)}-${dua(new Date(Date.UTC(tahun, bulan, 0)).getUTCDate())}`

/** Bulan kalender WIB */
export function bulanWIB(waktu: Date): { bulan: number; tahun: number } {
  const [tahun, bulan] = tanggalWIB(waktu).split('-').map(Number)
  return { bulan, tahun }
}

/** Bulan dari tanggal 'YYYY-MM-DD…' */
export const bulanDari = (tanggal: string): { bulan: number; tahun: number } =>
  ({ tahun: Number(tanggal.slice(0, 4)), bulan: Number(tanggal.slice(5, 7)) })

/** Potongan ini memotong tagihan bulan itu */
export function berlakuDiBulan(m: MasaPotongan, bulan: number, tahun: number): boolean {
  const awal = awalBulan(bulan, tahun)
  const akhir = akhirBulan(bulan, tahun)
  return (!m.berlaku_mulai || m.berlaku_mulai.slice(0, 10) <= akhir)
      && (!m.berlaku_sampai || m.berlaku_sampai.slice(0, 10) >= awal)
}

export type StatusMasa = 'akan_datang' | 'aktif' | 'segera_berakhir' | 'berakhir'

/** Hari dari hari ini (WIB) sampai tanggal itu; 0 = hari ini, minus = sudah lewat */
export function hariMenuju(tanggal: string, sekarang: Date): number {
  const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))
  return Math.round((utc(tanggal) - utc(tanggalWIB(sekarang))) / 86_400_000)
}

/** Berakhir sesudah tanggal berakhirnya lewat (WIB); akan datang sebelum bulan mulainya tiba */
export function statusMasa(m: MasaPotongan, sekarang: Date): StatusMasa {
  const hariIni = tanggalWIB(sekarang)
  if (m.berlaku_sampai && m.berlaku_sampai.slice(0, 10) < hariIni) return 'berakhir'
  if (m.berlaku_mulai && m.berlaku_mulai.slice(0, 10) > hariIni) return 'akan_datang'
  return m.berlaku_sampai && hariMenuju(m.berlaku_sampai, sekarang) <= 7 ? 'segera_berakhir' : 'aktif'
}

const namaBulan = (b: { bulan: number; tahun: number }): string => `${BULAN_PANJANG[b.bulan]} ${b.tahun}`

/** "Juli – September 2026", "Desember 2026 – Januari 2027", "Sejak Juli 2026", "Sampai Juli 2026", "Tanpa batas" */
export function labelMasa(m: MasaPotongan): string {
  const mulai  = m.berlaku_mulai ? bulanDari(m.berlaku_mulai) : null
  const sampai = m.berlaku_sampai ? bulanDari(m.berlaku_sampai) : null
  if (mulai && sampai) {
    if (periodeIndex(mulai.bulan, mulai.tahun) === periodeIndex(sampai.bulan, sampai.tahun)) return namaBulan(mulai)
    return mulai.tahun === sampai.tahun
      ? `${BULAN_PANJANG[mulai.bulan]} – ${namaBulan(sampai)}`
      : `${namaBulan(mulai)} – ${namaBulan(sampai)}`
  }
  if (mulai) return `Sejak ${namaBulan(mulai)}`
  if (sampai) return `Sampai ${namaBulan(sampai)}`
  return 'Tanpa batas'
}

/** Pilihan bulan di form, urut: { nilai 'YYYY-MM', label "Juli 2026" } dari `dari` sampai `sampai` */
export function daftarBulan(dari: { bulan: number; tahun: number }, sampai: { bulan: number; tahun: number }): { nilai: string; label: string }[] {
  const hasil: { nilai: string; label: string }[] = []
  for (let p = periodeIndex(dari.bulan, dari.tahun); p <= periodeIndex(sampai.bulan, sampai.tahun); p++) {
    const tahun = Math.floor((p - 1) / 12), bulan = p - tahun * 12
    hasil.push({ nilai: `${tahun}-${dua(bulan)}`, label: namaBulan({ bulan, tahun }) })
  }
  return hasil
}

/** 'YYYY-MM' dari form → kolom: awal bulan untuk mulai, akhir bulan untuk sampai; '' = null */
export const mulaiDariPilihan  = (v: string): string | null => (v ? `${v}-01` : null)
export const sampaiDariPilihan = (v: string): string | null =>
  (v ? akhirBulan(Number(v.slice(5, 7)), Number(v.slice(0, 4))) : null)
/** Bulan kalender WIB dari suatu waktu, 'YYYY-MM' — nilai pilihan bulan di form */
export const pilihanBulanWIB = (waktu: Date): string => tanggalWIB(waktu).slice(0, 7)
/** Kolom → 'YYYY-MM' untuk form; null = '' */
export const pilihanDari = (tanggal: string | null): string => (tanggal ? tanggal.slice(0, 7) : '')
