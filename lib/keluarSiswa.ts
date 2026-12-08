// Siswa pindah / keluar di tengah tahun ajaran (masukan bendahara 8 Des 2026, lima poin
// disetujui user):
//  1. "Keluarkan siswa" di Daftar Siswa: Pindah atau Keluar + tanggal keluar + catatan.
//     Kolomnya sama dengan yang diisi naik kelas (fungsi DB jalankan_naik_kelas): status
//     'alumni', jenis_alumni, kelas = nama kelas terakhir, tahun_lulus, kelas_id NULL —
//     ditambah tanggal_lulus (kolom DATE, ditambahkan 8 Des 2026).
//  2. Tagihan SESUDAH bulan terakhir ditagih yang belum tersentuh pembayaran sama sekali
//     dihapus; yang sudah dibayar sebagian (atau ada transaksi online / bukti transfer /
//     pengingat WA yang menunjuknya) tetap ada dan menjadi tunggakan alumni.
//  3. Tagihan sampai bulan terakhir yang belum lunas tetap tunggakan (perilaku alumni biasa).
//  4. Catat Manual bisa mencari siswa pindah/keluar yang masih punya sisa tagihan.
//  5. "Aktifkan kembali" di halaman Alumni, untuk siswa pindah/keluar yang salah dikeluarkan.
// Berkas ini dipakai server dan browser: hanya tipe, label, dan aturan murni.

export type JenisKeluar = 'pindah' | 'keluar'

export const LABEL_JENIS_KELUAR: Record<JenisKeluar, string> = {
  pindah: 'Pindah sekolah',
  keluar: 'Keluar',
}

export const adalahJenisKeluar = (v: unknown): v is JenisKeluar => v === 'pindah' || v === 'keluar'

/** Jenis siswa nonaktif (status 'alumni'): lulus lewat naik kelas, atau pindah/keluar */
export type JenisAlumni = 'lulus' | JenisKeluar

/** siswa.jenis_alumni → jenisnya; kosong / tak dikenal = lulus (data lama hasil naik kelas) */
export const bacaJenisAlumni = (v: string | null | undefined): JenisAlumni => adalahJenisKeluar(v) ? v : 'lulus'

/** Teks lencana siswa nonaktif di Tagihan Aktif dan Laporan */
export const LABEL_ALUMNI: Record<JenisAlumni, string> = { lulus: 'Alumni', pindah: 'Pindah', keluar: 'Keluar' }

/** Batas panjang catatan — sama dengan batas catatan tindak lanjut (catatan_tindak_lanjut) */
export const MAKS_CATATAN_KELUAR = 500

const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export interface BulanTahun { bulan: number; tahun: number }

export const labelBulanTahun = (b: BulanTahun): string => `${NAMA_BULAN[b.bulan - 1] ?? b.bulan} ${b.tahun}`

/** Urutan bulan sebagai satu angka, supaya bisa dibandingkan lintas tahun */
export const indeksBulan = (b: BulanTahun): number => b.tahun * 12 + (b.bulan - 1)

const POLA_TANGGAL = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' yang benar-benar ada di kalender, atau null */
export function bacaTanggal(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = POLA_TANGGAL.exec(v)
  if (!m) return null
  const [tahun, bulan, hari] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(Date.UTC(tahun, bulan - 1, hari))
  if (d.getUTCFullYear() !== tahun || d.getUTCMonth() !== bulan - 1 || d.getUTCDate() !== hari) return null
  return tahun >= 2000 ? v : null
}

/**
 * Bulan terakhir yang masih ditagih: bulan tanggal keluar, atau bulan sebelumnya kalau
 * bendahara memilih bulan keluar tidak ditagih (siswa keluar di awal bulan).
 */
export function bulanTerakhirDitagih(tanggal: string, tagihBulanKeluar: boolean): BulanTahun {
  const [tahun, bulan] = tanggal.split('-').map(Number)
  if (tagihBulanKeluar) return { bulan, tahun }
  return bulan === 1 ? { bulan: 12, tahun: tahun - 1 } : { bulan: bulan - 1, tahun }
}

/** Satu tagihan sesudah bulan terakhir ditagih */
export interface TagihanSesudahKeluar {
  id:        string
  bulan:     number
  tahun:     number
  nominal:   number
  terbayar:  number
  /** null = akan dihapus; selain itu alasan tagihan ini tetap ada */
  alasanTetap: string | null
}

export interface PratinjauKeluar {
  siswa: { id: string; nama: string; nis: string | null; kelas: string | null }
  bulanTerakhir: BulanTahun
  /** Tagihan sesudah bulan terakhir — yang alasanTetap-nya null akan dihapus */
  sesudah: TagihanSesudahKeluar[]
  /** Sisa tagihan sampai bulan terakhir yang belum lunas: tetap tercatat sebagai tunggakan */
  sisaSampaiKeluar: number
  bulanBelumLunas:  number
}

export interface HasilKeluar { dihapus: number; tetap: number }

/** Isi permintaan "Keluarkan siswa" (POST) yang sudah diperiksa */
export interface IsianKeluar {
  jenis:            JenisKeluar
  tanggal:          string
  tagihBulanKeluar: boolean
  catatan:          string | null
}

/** Periksa isi permintaan; string = pesan galat yang aman ditampilkan */
export function bacaIsianKeluar(body: unknown, hariIni: string): IsianKeluar | string {
  if (!body || typeof body !== 'object') return 'Isian tidak valid.'
  const b = body as Record<string, unknown>
  if (!adalahJenisKeluar(b.jenis)) return 'Pilih Pindah sekolah atau Keluar.'
  const tanggal = bacaTanggal(b.tanggal)
  if (!tanggal) return 'Tanggal keluar tidak valid.'
  if (tanggal > hariIni) return 'Tanggal keluar tidak boleh melewati hari ini.'
  if (typeof b.tagihBulanKeluar !== 'boolean') return 'Isian tidak valid.'
  if (b.catatan != null && typeof b.catatan !== 'string') return 'Catatan tidak valid.'
  const catatan = typeof b.catatan === 'string' ? b.catatan.trim() : ''
  if (catatan.length > MAKS_CATATAN_KELUAR) return `Catatan paling panjang ${MAKS_CATATAN_KELUAR} karakter.`
  return { jenis: b.jenis, tanggal, tagihBulanKeluar: b.tagihBulanKeluar, catatan: catatan || null }
}

/** Tanggal 'YYYY-MM-DD' → "12 Oktober 2026" */
export const formatTanggalPanjang = (tanggal: string): string => {
  const [tahun, bulan, hari] = tanggal.split('-').map(Number)
  return `${hari} ${NAMA_BULAN[bulan - 1] ?? bulan} ${tahun}`
}
