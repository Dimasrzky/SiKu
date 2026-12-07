import { BULAN_PANJANG } from './formatLaporan'
import type { MetodeBayar } from './metodeBayar'
import { bacaAlokasi, type PilihanBayar, type UnitBayar } from './rincianKomponen'

// Edit dan hapus pembayaran yang dicatat bendahara (keputusan user 2 Des 2026): komponen,
// bulan tagihan, jumlah, dan tanggal bayar; sejak 7 Des 2026 juga metodenya, untuk
// membetulkan pembayaran QRIS/transfer di sekolah yang dulu tercatat tunai. Keterangannya tetap. Siswanya tidak bisa diganti — salah
// siswa berarti hapus lalu catat ulang. Semua lewat /api/pembayaran/[id] dan satu fungsi
// database (ubah_pembayaran_manual): browser tetap tidak punya izin mengubah atau
// menghapus pembayaran. Setiap perubahan wajib beralasan dan tercatat di pembayaran_log.
//
// Berkas ini dipakai browser dan server.

/** Sama dengan pemeriksaan di fungsi database. Uang dari wali (online atau bukti transfer) bukan catatan bendahara. */
export const dicatatBendahara = (p: { sumber: string | null; gateway_trx_id: string | null; status: string }): boolean =>
  (p.sumber ?? 'manual') === 'manual' && !p.gateway_trx_id && p.status === 'terkonfirmasi'

/** Sama dengan constraint di tabel pembayaran_log */
export const MIN_ALASAN  = 5
export const MAKS_ALASAN = 300

export interface UnitEdit extends UnitBayar {
  warna: string | null
}

/** Jawaban GET /api/pembayaran/[id] */
export interface DataEditPembayaran {
  /** Penanda isi pembayaran ini saat dibaca; dikirim balik supaya perubahan orang lain tidak tertimpa */
  versi:    string
  jumlah:   number
  /** Tanggal kalender WIB, 'YYYY-MM-DD' */
  tanggal:  string
  /** Metode yang tercatat sekarang (lib/metodeBayar); bisa nilai lama di luar daftar */
  metode:   string | null
  /** Semua yang bisa dibayar siswa ini seandainya pembayaran ini belum ada, bulan terlama dulu */
  units:    UnitEdit[]
  /** Yang tercatat di pembayaran ini sekarang */
  awal:     PilihanBayar[]
  sebelum:  { label: string; jumlah: number }[]
  /** Alasan pembayaran ini belum bisa diubah atau dihapus; null kalau bisa */
  terkunci: string | null
}

/** Isi PATCH /api/pembayaran/[id] */
export interface UbahPembayaran {
  versi:   string
  /** null = komponen dan jumlahnya tetap, hanya tanggalnya yang berubah */
  pilihan: PilihanBayar[] | null
  /** Jumlah sisa semua yang dicentang, seperti yang dilihat — ditolak kalau sudah berubah */
  batas:   number
  jumlah:  number
  tanggal: string
  /** Ditulis ke semua baris hasilnya (keputusan user 7 Des 2026) */
  metode:  MetodeBayar
  alasan:  string
}

/** Isi DELETE /api/pembayaran/[id] */
export interface HapusPembayaran {
  versi:  string
  alasan: string
}

// ── Riwayat perubahan (pembayaran_log) ───────────────────────────────────────

export interface IsiLog {
  bulan:         number | null
  tahun:         number | null
  jumlah:        number
  tanggal_bayar: string
  alokasi:       unknown
  /** Salinan seluruh baris pembayaran, jadi metode ikut tercatat */
  metode?:       string | null
}

export interface LogPembayaran {
  id:            string
  alasan:        string
  nama_pengubah: string
  created_at:    string
  sebelum:       IsiLog
  sesudah:       IsiLog[]
}

export const SELECT_LOG = 'id, alasan, nama_pengubah, created_at, sebelum, sesudah'

/** "SPP, Dana Pendidikan Juli 2026" — pembayaran tanpa rincian komponen: "Tagihan Juli 2026" */
export function labelIsiLog(isi: Pick<IsiLog, 'bulan' | 'tahun' | 'alokasi'>): string {
  const nama  = (bacaAlokasi(isi.alokasi) ?? []).map(a => a.nama_komponen).filter(Boolean)
  const bulan = isi.bulan && isi.tahun ? ` ${BULAN_PANJANG[isi.bulan]} ${isi.tahun}` : ''
  return `${nama.length > 0 ? nama.join(', ') : 'Tagihan'}${bulan}`
}
