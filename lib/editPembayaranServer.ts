import crypto from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilPerPotong, ambilSemua } from './ambilSemua'
import {
  dicatatBendahara, labelIsiLog, MAKS_ALASAN, MIN_ALASAN,
  type DataEditPembayaran, type HapusPembayaran, type UbahPembayaran, type UnitEdit,
} from './editPembayaran'
import { metodeSah } from './metodeBayar'
import { bacaSiswaIds } from './pengingat/permintaan'
import {
  bacaAlokasi, bacaPilihan, bagiKeTagihan, pilihanPersis, pilihanSekarang, rincianKomponen, tanggalWIB, unitBayar,
  type BagianTagihan, type PilihanBayar, type TagihanBerincian,
} from './rincianKomponen'

// Sisi server edit dan hapus pembayaran manual (aturannya di lib/editPembayaran). Di sini
// yang dihitung hanya pembagian uangnya; semua pemeriksaan yang menentukan diulang fungsi
// database ubah_pembayaran_manual selagi datanya terkunci, dalam satu transaksi.
//
// Khusus server (service role). Setiap query dibatasi ke sekolah akun yang login.

type DbGalat = { code?: string; message?: string }

class GalatEdit extends Error {
  constructor(pesan: string, readonly status = 500, sebab: DbGalat | null = null) {
    super(pesan)
    if (status >= 500) console.error(`[edit-pembayaran] ${pesan}${sebab ? ` — ${sebab.code ?? ''} ${sebab.message ?? ''}` : ''}`)
  }
}

export type HasilServer<T> = { data: T; error: null } | { data: null; error: string; status: number }

async function jalankan<T>(kerja: () => Promise<T>): Promise<HasilServer<T>> {
  try {
    return { data: await kerja(), error: null }
  } catch (e) {
    if (e instanceof GalatEdit) return { data: null, error: e.message, status: e.status }
    console.error('[edit-pembayaran] galat tak terduga:', e)
    return { data: null, error: 'Terjadi kesalahan pada server.', status: 500 }
  }
}

const PESAN_BERUBAH = 'Pembayaran atau tagihannya berubah sejak form ini dibuka. Tutup, lalu buka lagi.'
const PESAN_BUKTI   = 'Siswa ini punya bukti transfer yang menunggu verifikasi. Tunggu sampai bukti itu diproses.'
const PESAN_ONLINE  = 'Wali siswa ini sedang membayar online. Coba lagi setelah pembayarannya selesai atau kedaluwarsa.'

/** Kode dari fungsi database → pesan untuk bendahara */
const PESAN_DB: Record<string, [pesan: string, status: number]> = {
  TIDAK_ADA:    ['Pembayaran tidak ditemukan. Mungkin sudah dihapus.', 404],
  BUKAN_MANUAL: ['Pembayaran dari wali (online atau bukti transfer) tidak bisa diubah atau dihapus.', 409],
  BERUBAH:      [PESAN_BERUBAH, 409],
  ADA_BUKTI:    [PESAN_BUKTI, 409],
  BAYAR_ONLINE: [PESAN_ONLINE, 409],
  LEBIH_BAYAR:  [PESAN_BERUBAH, 409],
  TIDAK_SAH:    [PESAN_BERUBAH, 409],
  TANGGAL:      ['Tanggal bayar tidak boleh di masa depan.', 400],
  // Kalimat dari trigger jaga_pembayaran_baru: tanggal lama yang keliru ikut ke baris bulan lain
  'Tanggal bayar tidak boleh di masa depan.': ['Tanggal bayar pembayaran ini di masa depan. Betulkan dulu tanggalnya.', 400],
  ALASAN:       [`Alasan wajib diisi, ${MIN_ALASAN}–${MAKS_ALASAN} huruf.`, 400],
}

/** Sama dengan fungsi database: transaksi online yang lebih lama dianggap tidak dipakai */
const MASA_TRANSAKSI_MS = 25 * 3_600_000

interface BayarRaw {
  id: string; siswa_id: string; tagihan_id: string; jumlah: number; alokasi: unknown
  tanggal_bayar: string; catatan: string | null; status: string; sumber: string | null; gateway_trx_id: string | null
  metode: string | null
}
interface TagihanRaw {
  id: string; bulan: number; tahun: number; total_nominal: number
  tagihan_item: { id: string; nama_komponen: string; nominal: number; potongan: number; komponen: { kelas_warna: string | null } | null }[]
}

const versiDari = (p: BayarRaw): string => crypto.createHash('sha256')
  .update(JSON.stringify([p.id, p.tagihan_id, p.jumlah, p.tanggal_bayar, p.catatan, p.alokasi, p.metode]))
  .digest('hex')

async function muatBayar(db: SupabaseClient, sekolahId: string, id: string): Promise<BayarRaw> {
  const { data, error } = await db.from('pembayaran')
    .select('id, siswa_id, tagihan_id, jumlah, alokasi, tanggal_bayar, catatan, status, sumber, gateway_trx_id, metode')
    .eq('id', id).eq('sekolah_id', sekolahId).maybeSingle()
  if (error) throw new GalatEdit('Data pembayaran gagal dimuat.', 500, error)
  const p = data as BayarRaw | null
  if (!p) throw new GalatEdit(...PESAN_DB.TIDAK_ADA)
  if (!dicatatBendahara(p)) throw new GalatEdit(...PESAN_DB.BUKAN_MANUAL)
  return p
}

/** Semua yang bisa dibayar siswa itu seandainya pembayaran `p` belum ada, lunas atau belum */
async function muatUnits(db: SupabaseClient, sekolahId: string, p: BayarRaw) {
  const tagihanRes = await ambilSemua<TagihanRaw>((dari, sampai) => db.from('tagihan')
    .select('id, bulan, tahun, total_nominal, tagihan_item(id, nama_komponen, nominal, potongan, komponen:komponen_id(kelas_warna))')
    .eq('sekolah_id', sekolahId).eq('siswa_id', p.siswa_id)
    .order('id').range(dari, sampai))
  if (tagihanRes.error) throw new GalatEdit('Data tagihan siswa gagal dimuat.', 500, tagihanRes.error)
  const ids = tagihanRes.data.map(t => t.id)

  type BayarLain = { id: string; tagihan_id: string; jumlah: number; alokasi: unknown }
  const bayarRes = await ambilPerPotong<BayarLain>(ids, (potong, dari, sampai) => db.from('pembayaran')
    .select('id, tagihan_id, jumlah, alokasi').in('tagihan_id', potong)
    .order('id').range(dari, sampai))
  if (bayarRes.error) throw new GalatEdit('Data pembayaran gagal dimuat.', 500, bayarRes.error)

  const tagihan = tagihanRes.data.map((t): TagihanBerincian & Pick<TagihanRaw, 'tagihan_item'> => {
    const bayar = bayarRes.data.filter(b => b.tagihan_id === t.id && b.id !== p.id)
    return {
      ...t, tagihan_item: t.tagihan_item ?? [],
      terbayar: bayar.reduce((s, b) => s + b.jumlah, 0),
      rincian:  rincianKomponen(t.total_nominal, t.tagihan_item ?? [], bayar),
    }
  })
  return { tagihan, units: unitBayar(tagihan), ids }
}

async function alasanTerkunci(db: SupabaseClient, sekolahId: string, siswaId: string, tagihanIds: string[]): Promise<string | null> {
  const [buktiRes, trxRes] = await Promise.all([
    db.from('verifikasi_pembayaran').select('id')
      .eq('sekolah_id', sekolahId).eq('siswa_id', siswaId).eq('status', 'menunggu').limit(1),
    ambilPerPotong<{ id: string; updated_at: string | null }>(tagihanIds, (potong, dari, sampai) => db.from('payment_gateway_trx')
      .select('id, updated_at').in('tagihan_id', potong).eq('status', 'pending')
      .order('id').range(dari, sampai)),
  ])
  if (buktiRes.error || trxRes.error) throw new GalatEdit('Data pembayaran siswa gagal diperiksa.', 500, buktiRes.error ?? trxRes.error)
  if ((buktiRes.data ?? []).length > 0) return PESAN_BUKTI
  const batas = Date.now() - MASA_TRANSAKSI_MS
  return trxRes.data.some(t => !t.updated_at || new Date(t.updated_at).getTime() > batas) ? PESAN_ONLINE : null
}

async function baca(db: SupabaseClient, sekolahId: string, id: string): Promise<DataEditPembayaran> {
  const p = await muatBayar(db, sekolahId, id)
  const { tagihan, units, ids } = await muatUnits(db, sekolahId, p)
  const asal    = tagihan.find(t => t.id === p.tagihan_id)
  const alokasi = bacaAlokasi(p.alokasi)

  const warna = new Map(tagihan.flatMap(t => t.tagihan_item.map(i => [i.id, i.komponen?.kelas_warna ?? null] as const)))
  // Tanpa rincian komponen: seluruh tagihannya, utuh atau per komponen
  const awal  = pilihanSekarang(units, (alokasi ?? [{ tagihan_item_id: null }])
    .map((a): PilihanBayar => ({ tagihan_id: p.tagihan_id, tagihan_item_id: a.tagihan_item_id })))
    .map(({ tagihan_id, tagihan_item_id }): PilihanBayar => ({ tagihan_id, tagihan_item_id }))

  const bulan = asal ? { bulan: asal.bulan, tahun: asal.tahun } : { bulan: null, tahun: null }
  return {
    versi:   versiDari(p),
    jumlah:  p.jumlah,
    tanggal: tanggalWIB(new Date(p.tanggal_bayar)),
    metode:  p.metode,
    units:   units.map((x): UnitEdit => ({ ...x, warna: x.tagihan_item_id ? warna.get(x.tagihan_item_id) ?? null : null })),
    awal,
    sebelum: alokasi
      ? alokasi.map(a => ({ label: labelIsiLog({ ...bulan, alokasi: [a] }), jumlah: a.jumlah }))
      : [{ label: labelIsiLog({ ...bulan, alokasi: null }), jumlah: p.jumlah }],
    terkunci: await alasanTerkunci(db, sekolahId, p.siswa_id, ids),
  }
}

// ── Penyimpanan ──────────────────────────────────────────────────────────────

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/
const teks = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function bacaHapus(body: unknown): HapusPembayaran | null {
  if (!body || typeof body !== 'object') return null
  const r = body as Record<string, unknown>
  const versi = teks(r.versi)
  return versi ? { versi, alasan: teks(r.alasan) } : null
}

function bacaUbah(body: unknown): UbahPembayaran | null {
  const dasar = bacaHapus(body)
  if (!dasar) return null
  const r       = body as Record<string, unknown>
  const pilihan = r.pilihan === null ? null : bacaPilihan(r.pilihan)
  if (r.pilihan !== null && !pilihan) return null
  if (!Number.isSafeInteger(r.jumlah) || (r.jumlah as number) <= 0 || !Number.isSafeInteger(r.batas)) return null
  if (typeof r.tanggal !== 'string' || !POLA_TANGGAL.test(r.tanggal)) return null
  // 31 Februari dibaca JavaScript sebagai 3 Maret
  const tanggal = new Date(`${r.tanggal}T00:00:00Z`)
  if (Number.isNaN(tanggal.getTime()) || tanggal.toISOString().slice(0, 10) !== r.tanggal) return null
  if (!metodeSah(r.metode)) return null
  return {
    ...dasar, pilihan, batas: r.batas as number, jumlah: r.jumlah as number, tanggal: r.tanggal, metode: r.metode,
  }
}

const alasanSah = (alasan: string): boolean => alasan.length >= MIN_ALASAN && alasan.length <= MAKS_ALASAN

async function panggilDb(
  db: SupabaseClient, sekolahId: string, userId: string, p: BayarRaw,
  isi: { bagian: BagianTagihan[] | null; tanggal: string | null; alasan: string; metode?: string },
): Promise<{ jumlahBaris: number; tagihanDihapus: boolean }> {
  const { data, error } = await db.rpc('ubah_pembayaran_manual', {
    p_sekolah_id:    sekolahId,
    p_pengubah_id:   userId,
    p_pembayaran_id: p.id,
    p_sebelum: {
      tagihan_id: p.tagihan_id, jumlah: p.jumlah, tanggal_bayar: p.tanggal_bayar, catatan: p.catatan, alokasi: p.alokasi ?? null,
      metode: p.metode,
    },
    p_bagian:  isi.bagian,
    p_tanggal: isi.tanggal,
    p_catatan: p.catatan,
    p_alasan:  isi.alasan,
    // Hanya dikirim kalau metodenya diganti: fungsi database sebelum 7 Des 2026 tidak
    // mengenal parameter ini, jadi perubahan lain tetap jalan sebelum SQL-nya dijalankan
    ...(isi.metode ? { p_metode: isi.metode } : {}),
  })
  if (error) {
    const dikenal = PESAN_DB[(error.message ?? '').trim()]
    if (dikenal) throw new GalatEdit(...dikenal)
    // PGRST202: SQL fitur ini belum dijalankan. 55P03 / 40P01: menunggu kunci terlalu lama.
    if (error.code === 'PGRST202' && isi.metode) throw new GalatEdit('Mengubah metode pembayaran belum disiapkan di database.', 503, error)
    if (error.code === 'PGRST202') throw new GalatEdit('Fitur edit pembayaran belum disiapkan di database.', 503, error)
    // 23514: constraint metode di tabel pembayaran belum menerima nilai ini
    if (error.code === '23514' && isi.metode) throw new GalatEdit('Metode ini belum diterima database. Jalankan dulu SQL metode pembayaran.', 503, error)
    if (error.code === '55P03' || error.code === '40P01') throw new GalatEdit('Sistem sedang mencatat pembayaran lain. Coba lagi sebentar.', 503, error)
    throw new GalatEdit('Perubahan gagal disimpan. Tidak ada yang berubah.', 500, error)
  }
  const hasil = data as { ids: string[]; tagihan_dihapus: boolean }
  return { jumlahBaris: hasil.ids.length, tagihanDihapus: hasil.tagihan_dihapus }
}

async function ubah(db: SupabaseClient, sekolahId: string, userId: string, id: string, isian: UbahPembayaran) {
  if (!alasanSah(isian.alasan)) throw new GalatEdit(...PESAN_DB.ALASAN)
  const hariIni = tanggalWIB(new Date())
  const p = await muatBayar(db, sekolahId, id)
  if (versiDari(p) !== isian.versi) throw new GalatEdit(...PESAN_DB.BERUBAH)

  // Tanggal yang tidak diganti mempertahankan jamnya. Tanggal baru ditulis dengan cara yang
  // sama dengan Catat Pembayaran.
  const tanggalTetap = tanggalWIB(new Date(p.tanggal_bayar)) === isian.tanggal
  if (!tanggalTetap && isian.tanggal > hariIni) throw new GalatEdit(...PESAN_DB.TANGGAL)
  const metodeBaru = isian.metode !== p.metode ? isian.metode : undefined

  let bagian: BagianTagihan[] | null = null
  if (isian.pilihan === null) {
    if (isian.jumlah !== p.jumlah) throw new GalatEdit('Isian tidak valid.', 400)
    if (tanggalTetap && !metodeBaru) throw new GalatEdit('Belum ada yang diubah.', 400)
  } else {
    const { units } = await muatUnits(db, sekolahId, p)
    const dipilih   = pilihanPersis(units, isian.pilihan)
    if (!dipilih || dipilih.reduce((s, x) => s + x.sisa, 0) !== isian.batas) throw new GalatEdit(...PESAN_DB.BERUBAH)
    if (isian.jumlah > isian.batas) throw new GalatEdit('Jumlah melebihi sisa yang dicentang.', 400)
    bagian = bagiKeTagihan(dipilih, isian.jumlah)
  }

  return panggilDb(db, sekolahId, userId, p, {
    bagian, alasan: isian.alasan, metode: metodeBaru,
    tanggal: tanggalTetap ? p.tanggal_bayar : new Date(isian.tanggal).toISOString(),
  })
}

async function hapus(db: SupabaseClient, sekolahId: string, userId: string, id: string, isian: HapusPembayaran) {
  if (!alasanSah(isian.alasan)) throw new GalatEdit(...PESAN_DB.ALASAN)
  const p = await muatBayar(db, sekolahId, id)
  if (versiDari(p) !== isian.versi) throw new GalatEdit(...PESAN_DB.BERUBAH)
  return panggilDb(db, sekolahId, userId, p, { bagian: [], tanggal: null, alasan: isian.alasan })
}

// ── Pintu masuk ──────────────────────────────────────────────────────────────

const TIDAK_ADA    = { data: null, error: PESAN_DB.TIDAK_ADA[0], status: 404 } as const
const ISIAN_KELIRU = { data: null, error: 'Isian tidak valid.', status: 400 } as const

export async function bacaEditPembayaran(db: SupabaseClient, sekolahId: string, id: unknown): Promise<HasilServer<DataEditPembayaran>> {
  const sah = bacaSiswaIds([id], 1)
  return sah ? jalankan(() => baca(db, sekolahId, sah[0])) : TIDAK_ADA
}

export async function ubahPembayaran(db: SupabaseClient, sekolahId: string, userId: string, id: unknown, body: unknown) {
  const sah = bacaSiswaIds([id], 1)
  if (!sah) return TIDAK_ADA
  const isian = bacaUbah(body)
  return isian ? jalankan(() => ubah(db, sekolahId, userId, sah[0], isian)) : ISIAN_KELIRU
}

export async function hapusPembayaran(db: SupabaseClient, sekolahId: string, userId: string, id: unknown, body: unknown) {
  const sah = bacaSiswaIds([id], 1)
  if (!sah) return TIDAK_ADA
  const isian = bacaHapus(body)
  return isian ? jalankan(() => hapus(db, sekolahId, userId, sah[0], isian)) : ISIAN_KELIRU
}
