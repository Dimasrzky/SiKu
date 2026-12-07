import type { PostgrestError } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { ambilPerPotong } from './ambilSemua'
import { bacaIsiKwitansi, nomorKwitansi, type DataKwitansi, type TandaKwitansi } from './kwitansi'
import { isiKwitansiTerkini, type BayarKwitansi, type TagihanKwitansi } from './kwitansiTerkini'

// Kwitansi tersimpan (tabel `kwitansi`, keputusan user 4 Des 2026): nomor tetap, supaya
// kwitansi yang dibawa orang tua bisa dicocokkan dan dicetak ulang kapan saja. Baris
// kwitansi tidak pernah diubah; salinan isinya saat terbit dipakai selama pembayarannya
// tidak berubah. Kalau pembayarannya diubah lewat Edit Pembayaran, isi kwitansi disusun
// ulang dari data pembayaran terbaru dan diberi cap DIUBAH (koreksi user 4 Des 2026 —
// sebelumnya isi tetap seperti saat terbit). Semua pembayarannya dihapus → DIBATALKAN,
// isinya salinan terakhir saat terbit. Hanya untuk 'use client'.

type Hasil<T> = { data: T; error: null } | { data: null; error: string }

/** Kwitansi beserta keadaan pembayarannya sekarang */
export interface KwitansiTersimpan {
  id:          string
  /** Isi yang ditampilkan/dicetak: salinan saat terbit, atau data terbaru kalau 'diubah' */
  data:        DataKwitansi
  /** Isi saat terbit — pembanding dengan kertas yang dipegang orang tua */
  asli:        DataKwitansi
  /** Waktu terbit (created_at) */
  diterbitkan: string
  tanda:       TandaKwitansi
  /** Nomor WA orang tua sekarang — untuk tombol WhatsApp */
  noWa:        string | null
}

/** Tabel kwitansi belum dibuat — SQL kwitansi (4 Des 2026) belum dijalankan */
const tabelBelumAda = (e: PostgrestError) => e.code === 'PGRST205' || e.code === '42P01'

const PESAN_BELUM_ADA = 'Penyimpanan kwitansi belum disiapkan di database.'

const MAKS_COBA_NOMOR = 4

/**
 * Simpan kwitansi untuk pembayaran yang baru dicatat. Nomor yang kebetulan sudah dipakai
 * (unik per sekolah) diganti nomor baru; yang dikembalikan adalah isi yang tersimpan.
 */
export async function terbitkanKwitansi(p: {
  sekolahId: string; siswaId: string; pembayaranIds: string[]; data: DataKwitansi
}): Promise<Hasil<{ id: string; data: DataKwitansi; diterbitkan: string }>> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { data: null, error: 'Sesi berakhir. Masuk lagi lalu coba ulang.' }
  const { data: prof } = await supabase.from('profiles').select('nama').eq('id', session.user.id).maybeSingle()
  const penerima = ((prof as { nama: string | null } | null)?.nama ?? '').trim() || null

  let isi: DataKwitansi = { ...p.data, penerima }
  for (let coba = 0; coba < MAKS_COBA_NOMOR; coba++) {
    const { data, error } = await supabase
      .from('kwitansi')
      .insert({ sekolah_id: p.sekolahId, siswa_id: p.siswaId, nomor: isi.nomor, pembayaran_ids: p.pembayaranIds, isi })
      .select('id, created_at')
      .single()
    if (!error && data) {
      const row = data as { id: string; created_at: string }
      return { data: { id: row.id, data: isi, diterbitkan: row.created_at }, error: null }
    }
    if (error?.code === '23505') { isi = { ...isi, nomor: nomorKwitansi(isi.tanggalBayar) }; continue }
    console.error('[Kwitansi] gagal disimpan:', error)
    return { data: null, error: error && tabelBelumAda(error) ? PESAN_BELUM_ADA : 'Kwitansi gagal disimpan. Periksa koneksi lalu coba lagi.' }
  }
  return { data: null, error: 'Kwitansi gagal disimpan. Coba lagi.' }
}

type BarisKwitansiRaw = {
  id: string; nomor: string; siswa_id: string | null; pembayaran_ids: string[]; isi: unknown; created_at: string
}

/**
 * Nomor WA orang tua sekarang. Dibaca terpisah: kwitansi.siswa_id sengaja tanpa foreign
 * key (kwitansi tetap ada walau siswanya dihapus), jadi PostgREST tidak bisa menyambung
 * `siswa:siswa_id(...)`. Gagal atau siswa sudah tidak ada → null (tombol WA nonaktif).
 */
async function noWaSiswa(sekolahId: string, siswaId: string | null): Promise<string | null> {
  if (!siswaId) return null
  const { data } = await supabase.from('siswa').select('no_wa').eq('id', siswaId).eq('sekolah_id', sekolahId).maybeSingle()
  return (data as { no_wa: string | null } | null)?.no_wa?.trim() || null
}

const GAGAL_PERIKSA = 'Keadaan pembayaran kwitansi ini gagal diperiksa. Coba lagi.'

/**
 * Id pembayaran kwitansi ini sekarang: id saat terbit beserta baris hasil Edit Pembayaran
 * (pembayaran yang dipindah ke beberapa bulan dipecah menjadi baris baru; pembayaran_log
 * mencatat id asal dan semua hasilnya). Diulang sampai tidak bertambah, karena baris hasil
 * bisa diedit lagi.
 */
async function idTerkini(sekolahId: string, idsAwal: string[]): Promise<Hasil<string[]>> {
  const ids = new Set(idsAwal)
  for (let putaran = 0; putaran < 5; putaran++) {
    const { data, error } = await supabase.from('pembayaran_log').select('pembayaran_ids')
      .eq('sekolah_id', sekolahId).overlaps('pembayaran_ids', [...ids]).limit(500)
    // Tabel riwayat edit belum ada di sekolah yang belum menjalankan SQL Edit Pembayaran
    if (error) return tabelBelumAda(error) ? { data: [...ids], error: null } : { data: null, error: GAGAL_PERIKSA }
    const sebelum = ids.size
    for (const l of (data ?? []) as { pembayaran_ids: string[] }[]) for (const id of l.pembayaran_ids) ids.add(id)
    if (ids.size === sebelum) break
  }
  return { data: [...ids], error: null }
}

type BayarRaw = BayarKwitansi

/** Isi kwitansi dari data pembayaran terbaru (aturannya di lib/kwitansiTerkini) */
async function susunTerkini(sekolahId: string, asli: DataKwitansi, baris: BayarRaw[]): Promise<Hasil<DataKwitansi>> {
  const tagihanIds = [...new Set(baris.map(p => p.tagihan_id))]
  const [tRes, semuaRes] = await Promise.all([
    supabase.from('tagihan').select('id, bulan, tahun, total_nominal, tagihan_item(id, nama_komponen, nominal, potongan)')
      .eq('sekolah_id', sekolahId).in('id', tagihanIds).limit(tagihanIds.length),
    supabase.from('pembayaran').select('id, tagihan_id, jumlah, alokasi, tanggal_bayar')
      .eq('sekolah_id', sekolahId).in('tagihan_id', tagihanIds).limit(2000),
  ])
  if (tRes.error || semuaRes.error) return { data: null, error: GAGAL_PERIKSA }
  const isi = isiKwitansiTerkini(asli, baris, (tRes.data ?? []) as TagihanKwitansi[], (semuaRes.data ?? []) as BayarKwitansi[])
  return isi ? { data: isi, error: null } : { data: null, error: GAGAL_PERIKSA }
}

/** Satu kwitansi menurut id atau nomornya; data null = tidak ditemukan */
export async function muatKwitansi(
  sekolahId: string, cari: { id: string } | { nomor: string },
): Promise<Hasil<KwitansiTersimpan | null>> {
  let q = supabase
    .from('kwitansi')
    .select('id, nomor, siswa_id, pembayaran_ids, isi, created_at')
    .eq('sekolah_id', sekolahId)
  q = 'id' in cari ? q.eq('id', cari.id) : q.eq('nomor', cari.nomor)
  const { data, error } = await q.maybeSingle()
  if (error) {
    console.error('[Kwitansi] gagal dimuat:', error)
    return { data: null, error: tabelBelumAda(error) ? PESAN_BELUM_ADA : 'Kwitansi gagal dimuat. Periksa koneksi lalu coba lagi.' }
  }
  const row = data as BarisKwitansiRaw | null
  if (!row) return { data: null, error: null }
  const isi = bacaIsiKwitansi(row.isi)
  if (!isi) return { data: null, error: 'Isi kwitansi ini rusak dan tidak bisa ditampilkan.' }

  const asli = { ...isi, nomor: row.nomor }

  const ids = await idTerkini(sekolahId, row.pembayaran_ids)
  if (ids.error !== null) return ids
  const [bayarRes, logRes, noWa] = await Promise.all([
    supabase.from('pembayaran').select('id, tagihan_id, jumlah, alokasi, tanggal_bayar, metode')
      .eq('sekolah_id', sekolahId).in('id', ids.data).limit(ids.data.length),
    supabase.from('pembayaran_log').select('id').eq('sekolah_id', sekolahId)
      .overlaps('pembayaran_ids', ids.data).gt('created_at', row.created_at).limit(1),
    noWaSiswa(sekolahId, row.siswa_id),
  ])
  if (bayarRes.error || (logRes.error && !tabelBelumAda(logRes.error))) return { data: null, error: GAGAL_PERIKSA }
  const baris = (bayarRes.data ?? []) as BayarRaw[]
  const ada   = new Set(baris.map(p => p.id))

  // Semua pembayarannya sudah tidak ada → dibatalkan; ada Edit Pembayaran sesudah terbit,
  // atau sebagian baris hilang (mis. pembatalan bayar di muka) → diubah
  const tanda: TandaKwitansi = baris.length === 0 ? 'dibatalkan'
    : (logRes.data ?? []).length > 0 || row.pembayaran_ids.some(id => !ada.has(id)) ? 'diubah'
    : null

  let tampil = asli
  if (tanda === 'diubah') {
    const terkini = await susunTerkini(sekolahId, asli, baris)
    if (terkini.error !== null) return terkini
    tampil = terkini.data
  }
  return { data: { id: row.id, data: tampil, asli, diterbitkan: row.created_at, tanda, noWa }, error: null }
}

/**
 * Kwitansi untuk baris-baris pembayaran di halaman Pembayaran: id pembayaran → {id, nomor}.
 * Tabel yang belum dibuat dianggap tanpa kwitansi.
 */
export async function petaKwitansi(sekolahId: string, pembayaranIds: string[]): Promise<Map<string, { id: string; nomor: string }>> {
  const peta = new Map<string, { id: string; nomor: string }>()
  if (pembayaranIds.length === 0) return peta
  const { data, error } = await ambilPerPotong<{ id: string; nomor: string; pembayaran_ids: string[] }>(
    pembayaranIds,
    (ids, dari, sampai) => supabase
      .from('kwitansi')
      .select('id, nomor, pembayaran_ids')
      .eq('sekolah_id', sekolahId)
      .overlaps('pembayaran_ids', ids)
      .order('id')
      .range(dari, sampai),
  )
  if (error && !tabelBelumAda(error)) console.error('[Kwitansi] daftar gagal dimuat:', error)
  for (const k of data) for (const pid of k.pembayaran_ids) if (!peta.has(pid)) peta.set(pid, { id: k.id, nomor: k.nomor })
  return peta
}
