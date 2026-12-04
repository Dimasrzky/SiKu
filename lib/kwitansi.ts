// Data kwitansi pembayaran manual (Tagihan Aktif → Catat Pembayaran Manual, permintaan
// user 4 Des 2026). Bagian ringan tanpa jsPDF — PDF-nya di lib/kwitansiPdf (diimpor
// dinamis). Nomor kwitansi = tanggal bayar + kode acak. Kwitansi disimpan di tabel
// `kwitansi` (lib/kwitansiDb) beserta salinan isinya saat terbit, supaya cetak ulang
// selalu sama dengan kertas yang dipegang orang tua.

export interface BarisKwitansi {
  /** "SPP Desember 2026" (labelUnit) */
  label:  string
  jumlah: number
  /** Sisa komponen itu sesudah pembayaran ini; 0 = lunas */
  sisa:   number
}

export interface DataKwitansi {
  nomor:        string
  namaSiswa:    string
  nis:          string | null
  kelas:        string | null
  namaWali:     string | null
  /** YYYY-MM-DD, tanggal bayar yang diisi bendahara */
  tanggalBayar: string
  metode:       string
  catatan:      string | null
  rincian:      BarisKwitansi[]
  total:        number
  /** Nama Lengkap akun bendahara yang menerbitkan — penanda tangan, juga saat dicetak ulang */
  penerima:     string | null
}

/**
 * Pembayaran di kwitansi ini sudah diubah lewat Edit Pembayaran (atau sebagian dihapus)
 * sesudah kwitansi terbit, atau semuanya sudah dihapus/dibatalkan. null = masih sesuai.
 */
export type TandaKwitansi = 'diubah' | 'dibatalkan' | null

export const POLA_NOMOR_KWITANSI = /^KW-\d{8}-[0-9A-F]{6}$/

/** Isian kotak cari yang berupa nomor kwitansi: "kw-20261204-7f3a9c " → "KW-20261204-7F3A9C" */
export function bacaNomorKwitansi(isian: string): string | null {
  const nomor = isian.trim().toUpperCase()
  return POLA_NOMOR_KWITANSI.test(nomor) ? nomor : null
}

const teksAtauNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const angka = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Isi kwitansi tersimpan (kolom jsonb `isi`); null kalau bentuknya rusak */
export function bacaIsiKwitansi(raw: unknown): DataKwitansi | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const total = angka(r.total)
  if (typeof r.nomor !== 'string' || typeof r.namaSiswa !== 'string' || typeof r.tanggalBayar !== 'string'
    || typeof r.metode !== 'string' || total === null || !Array.isArray(r.rincian)) return null
  const rincian: BarisKwitansi[] = []
  for (const b of r.rincian) {
    const x = (b ?? {}) as Record<string, unknown>
    const jumlah = angka(x.jumlah)
    const sisa   = angka(x.sisa)
    if (typeof x.label !== 'string' || jumlah === null || sisa === null) return null
    rincian.push({ label: x.label, jumlah, sisa })
  }
  return {
    nomor: r.nomor, namaSiswa: r.namaSiswa, tanggalBayar: r.tanggalBayar, metode: r.metode, total, rincian,
    nis: teksAtauNull(r.nis), kelas: teksAtauNull(r.kelas), namaWali: teksAtauNull(r.namaWali),
    catatan: teksAtauNull(r.catatan), penerima: teksAtauNull(r.penerima),
  }
}

/** "4 Desember 2026 pukul 19.57" dari waktu ISO, menurut WIB */
export const waktuKwitansi = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })

const METODE: Record<string, string> = { tunai: 'Tunai', transfer: 'Transfer', qris: 'QRIS' }

export const labelMetode = (m: string) => METODE[m] ?? (m.charAt(0).toUpperCase() + m.slice(1))

/** "2026-12-04" → "4 Desember 2026" */
export const tanggalKwitansi = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

/** "KW-20261204-7F3A9C": tanggal bayar + 6 huruf heksadesimal acak */
export function nomorKwitansi(tanggalBayar: string): string {
  const acak = new Uint8Array(3)
  crypto.getRandomValues(acak)
  const kode = Array.from(acak, b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `KW-${tanggalBayar.replace(/-/g, '')}-${kode}`
}

export const namaBerkasKwitansi = (k: DataKwitansi) =>
  `Kwitansi_${k.namaSiswa.replace(/[^\w-]+/g, '_')}_${k.nomor}.pdf`

const formatRp = (n: number) => 'Rp ' + n.toLocaleString('id-ID')

/**
 * Pesan pengantar wa.me ke orang tua. wa.me tidak bisa melampirkan berkas, jadi PDF
 * kwitansinya dilampirkan sendiri oleh bendahara di chat yang terbuka.
 */
export function pesanWaKwitansi(k: DataKwitansi, namaSekolah: string): string {
  const wali    = k.namaWali || 'Orang Tua/Wali'
  const sekolah = namaSekolah || 'Admin Sekolah'
  return [
    'Assalamualaikum wr. wb.',
    '',
    `Yth. Bapak/Ibu *${wali}*`,
    '',
    `Terima kasih, pembayaran ananda *${k.namaSiswa}*${k.kelas ? ` (${k.kelas})` : ''} sebesar *${formatRp(k.total)}* pada ${tanggalKwitansi(k.tanggalBayar)} telah kami terima.`,
    '',
    `*No. Kwitansi* : ${k.nomor}`,
    '',
    'Kwitansi pembayaran kami lampirkan bersama pesan ini.',
    '',
    '_Hormat kami,_',
    `_${sekolah}_`,
  ].join('\n')
}
