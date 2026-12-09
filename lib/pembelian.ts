import { tanggalWIB } from './rincianKomponen'

// Pembelian komponen per pembelian (mis. seragam yang dibeli bertahap) — diputuskan 9 Des 2026
// atas masukan bendahara SMA GAMA:
// - setiap pembelian = satu baris tagihan_item bertanda `dibeli_pada`, di tagihan bulan
//   berjalan siswa itu (tagihan lunas terbuka lagi untuk sisanya);
// - pembelian berikutnya tidak pernah menimpa yang lama, dan komponennya tidak pernah
//   ditagih otomatis (jenis per_pembelian, lib/komponenTagihan);
// - bendahara cukup mengisi nominal, tanpa potongan beasiswa;
// - jatuh tempo ikut tagihan bulan itu: pembelian yang dicatat sesudahnya langsung menunggak;
// - pembelian hanya bisa diubah atau dihapus selama belum dibayar sama sekali.
//
// Berkas ini dipakai browser dan server. Yang menulis ada di lib/pembelianServer.

/** Sama dengan constraint tagihan_item_catatan_pembelian_check */
export const MAKS_CATATAN_PEMBELIAN = 200
export const MAKS_NOMINAL_PEMBELIAN = 100_000_000

export interface PembelianBaris {
  id:            string
  tagihan_id:    string
  siswa_id:      string
  siswa_nama:    string
  kelas_nama:    string | null
  kelas_warna:   string | null
  komponen_id:   string | null
  nama_komponen: string
  nominal:       number
  /** Tanggal beli, 'YYYY-MM-DD' (WIB) */
  tanggal:       string
  catatan:       string | null
  /** Bulan tagihan yang memuatnya */
  bulan:         number
  tahun:         number
  terbayar:      number
  /** null = boleh diubah/dihapus; selain itu alasannya */
  terkunci:      string | null
}

export interface IsianPembelian {
  nominal: number
  tanggal: string
  catatan: string | null
}

export interface IsianPembelianBaru extends IsianPembelian {
  siswa_id:    string
  komponen_id: string
}

export const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/

export const bacaUuid = (v: unknown): string | null =>
  typeof v === 'string' && POLA_UUID.test(v) ? v.toLowerCase() : null

/** Tanggal 'YYYY-MM-DD' yang ada di kalender, tidak di masa depan (WIB), dan tidak sebelum 2000 */
export function tanggalBeliSah(tanggal: string, sekarang: Date): boolean {
  if (!POLA_TANGGAL.test(tanggal)) return false
  const d = new Date(`${tanggal}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== tanggal) return false
  return tanggal >= '2000-01-01' && tanggal <= tanggalWIB(sekarang)
}

/** Isian nominal + tanggal + catatan; string = pesan galat untuk bendahara */
export function bacaIsianPembelian(raw: unknown, sekarang: Date): IsianPembelian | string {
  if (!raw || typeof raw !== 'object') return 'Isian tidak valid.'
  const { nominal, tanggal, catatan } = raw as Record<string, unknown>
  if (typeof nominal !== 'number' || !Number.isInteger(nominal) || nominal <= 0) return 'Nominal harus lebih dari Rp 0.'
  if (nominal > MAKS_NOMINAL_PEMBELIAN) return 'Nominal terlalu besar.'
  if (typeof tanggal !== 'string' || !tanggalBeliSah(tanggal, sekarang)) return 'Tanggal beli tidak valid atau di masa depan.'
  if (catatan !== undefined && catatan !== null && typeof catatan !== 'string') return 'Catatan tidak valid.'
  const teks = typeof catatan === 'string' ? catatan.trim() : ''
  if (teks.length > MAKS_CATATAN_PEMBELIAN) return `Catatan paling banyak ${MAKS_CATATAN_PEMBELIAN} huruf.`
  return { nominal, tanggal, catatan: teks || null }
}

export function bacaIsianPembelianBaru(raw: unknown, sekarang: Date): IsianPembelianBaru | string {
  const isian = bacaIsianPembelian(raw, sekarang)
  if (typeof isian === 'string') return isian
  const { siswa_id, komponen_id } = raw as Record<string, unknown>
  const siswaId    = bacaUuid(siswa_id)
  const komponenId = bacaUuid(komponen_id)
  if (!siswaId) return 'Pilih siswa dulu.'
  if (!komponenId) return 'Pilih komponen dulu.'
  return { ...isian, siswa_id: siswaId, komponen_id: komponenId }
}

/** Tanggal beli → tagihan_item.dibeli_pada (tengah malam WIB) */
export const keDibeliPada = (tanggal: string): string => `${tanggal}T00:00:00+07:00`

/** tagihan_item.dibeli_pada → tanggal beli 'YYYY-MM-DD' (WIB) */
export const dariDibeliPada = (iso: string): string => tanggalWIB(new Date(iso))
