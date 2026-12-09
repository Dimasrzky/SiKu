import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilPerPotong } from './ambilSemua'
import { runGenerate } from './generateTagihan'
import { jenisPembelian } from './komponenTagihan'
import {
  bacaIsianPembelian, bacaIsianPembelianBaru, bacaUuid, dariDibeliPada, keDibeliPada,
  type PembelianBaris,
} from './pembelian'
import { bulanTahunWIB } from './pengingat/waktu'
import { bacaAlokasi, rincianKomponen, type AlokasiKomponen } from './rincianKomponen'

// Catat, ubah, dan hapus pembelian (aturannya di lib/pembelian). Khusus server: memakai
// service role, jadi setiap baris wajib disaring per sekolah pemanggil.
//
// Urutan tulis selalu rincian dulu, baru total — dengan total yang dikunci pada nilai yang
// dibaca (.eq('total_nominal', lama)). Kalau total berubah di tengah jalan, rinciannya
// dikembalikan dan bendahara diminta mencoba lagi. Status tagihan dihitung database dari
// total dan pembayarannya.

export type HasilServer<T> = { data: T; error: null } | { data: null; error: string; status: number }

/** Galat yang pesannya aman ditampilkan; rincian dari database hanya masuk log server */
class GalatPembelian extends Error {
  status: number
  constructor(pesan: string, status = 500, sebab?: { code?: string; message?: string } | null) {
    super(pesan)
    this.status = status
    if (sebab) console.error(`[pembelian] ${pesan} — ${sebab.code ?? ''} ${sebab.message ?? ''}`)
  }
}

async function jalankan<T>(kerja: () => Promise<T>): Promise<HasilServer<T>> {
  try {
    return { data: await kerja(), error: null }
  } catch (e) {
    if (e instanceof GalatPembelian) return { data: null, error: e.message, status: e.status }
    console.error('[pembelian] galat tak terduga:', e)
    return { data: null, error: 'Terjadi kesalahan pada server.', status: 500 }
  }
}

const PESAN_BERUBAH = 'Tagihan siswa ini berubah saat pembelian disimpan. Muat ulang halaman, lalu coba lagi.'
const PESAN_BUKTI   = 'Siswa ini punya bukti transfer yang menunggu verifikasi. Tunggu sampai bukti itu diproses.'
const PESAN_ONLINE  = 'Wali siswa ini sedang membayar online. Coba lagi setelah pembayarannya selesai atau kedaluwarsa.'
const PESAN_POLOS   = 'Tagihan bulan ini punya pembayaran tanpa rincian komponen, jadi pembelian tidak bisa ditambahkan atau diubah di tagihan ini.'
const PESAN_DIBAYAR = 'Pembelian ini sudah dibayar. Hapus atau ubah pembayarannya dulu di halaman Pembayaran.'

/** Transaksi online yang belum diperbarui selama ini dianggap kedaluwarsa (sama dengan Edit Pembayaran) */
const MASA_TRANSAKSI_MS = 25 * 3_600_000

type ItemRaw = {
  id: string; tagihan_id: string; komponen_id: string | null; nama_komponen: string
  nominal: number; potongan: number; dibeli_pada: string | null; catatan_pembelian: string | null
}
type PembayaranRaw = { id: string; tagihan_id: string; jumlah: number; alokasi: unknown }
type TagihanRaw = {
  id: string; siswa_id: string; bulan: number; tahun: number; total_nominal: number; status: string
  tagihan_item: Omit<ItemRaw, 'tagihan_id'>[]
}

const ITEM_SELECT    = 'id, komponen_id, nama_komponen, nominal, potongan, dibeli_pada, catatan_pembelian'
const TAGIHAN_SELECT = `id, siswa_id, bulan, tahun, total_nominal, status, tagihan_item(${ITEM_SELECT})`

/** Alasan tagihan siswa tidak boleh diubah sekarang; null = boleh */
async function alasanTerkunci(db: SupabaseClient, sekolahId: string, siswaId: string, tagihanId: string): Promise<string | null> {
  const [buktiRes, trxRes] = await Promise.all([
    db.from('verifikasi_pembayaran').select('id')
      .eq('sekolah_id', sekolahId).eq('siswa_id', siswaId).eq('status', 'menunggu').limit(1),
    db.from('payment_gateway_trx').select('id, updated_at')
      .eq('tagihan_id', tagihanId).eq('status', 'pending').limit(50),
  ])
  if (buktiRes.error || trxRes.error) throw new GalatPembelian('Data pembayaran siswa gagal diperiksa.', 500, buktiRes.error ?? trxRes.error)
  if ((buktiRes.data ?? []).length > 0) return PESAN_BUKTI
  const batas = Date.now() - MASA_TRANSAKSI_MS
  const trx   = (trxRes.data ?? []) as { id: string; updated_at: string | null }[]
  return trx.some(t => !t.updated_at || new Date(t.updated_at).getTime() > batas) ? PESAN_ONLINE : null
}

async function muatPembayaran(db: SupabaseClient, sekolahId: string, tagihanIds: string[]): Promise<PembayaranRaw[]> {
  if (tagihanIds.length === 0) return []
  const res = await ambilPerPotong<PembayaranRaw>(tagihanIds, (ids, dari, sampai) => db
    .from('pembayaran').select('id, tagihan_id, jumlah, alokasi')
    .eq('sekolah_id', sekolahId).in('tagihan_id', ids)
    .order('id').range(dari, sampai))
  if (res.error) throw new GalatPembelian('Data pembayaran gagal dimuat.', 500, res.error)
  return res.data
}

/** Jumlah yang sudah dialokasikan ke satu baris rincian */
const terbayarItem = (itemId: string, pembayaran: PembayaranRaw[]): number =>
  pembayaran.reduce((s, p) => s + (bacaAlokasi(p.alokasi) ?? [])
    .filter(a => a.tagihan_item_id === itemId).reduce((t, a) => t + a.jumlah, 0), 0)

const adaPolos = (pembayaran: PembayaranRaw[]): boolean => pembayaran.some(p => !bacaAlokasi(p.alokasi))

/** Alasan baris pembelian tidak bisa diubah/dihapus menurut pembayarannya; null = bisa */
function kunciBaris(itemId: string, pembayaranTagihan: PembayaranRaw[]): string | null {
  if (terbayarItem(itemId, pembayaranTagihan) > 0) return PESAN_DIBAYAR
  if (adaPolos(pembayaranTagihan)) return PESAN_POLOS
  return null
}

// ── Daftar ───────────────────────────────────────────────────────────────────

type ItemDaftarRaw = ItemRaw & {
  tagihan: {
    id: string; sekolah_id: string; bulan: number; tahun: number
    siswa: { id: string; nama: string; kelas: { nama: string; warna: string | null } | null } | null
  } | null
}

const MAKS_DAFTAR = 1000

export async function daftarPembelian(db: SupabaseClient, sekolahId: string): Promise<HasilServer<PembelianBaris[]>> {
  return jalankan(async () => {
    const { data, error } = await db
      .from('tagihan_item')
      .select(`tagihan_id, ${ITEM_SELECT}, tagihan:tagihan_id!inner(id, sekolah_id, bulan, tahun, siswa:siswa_id(id, nama, kelas:kelas_id(nama, warna)))`)
      .eq('tagihan.sekolah_id', sekolahId)
      .not('dibeli_pada', 'is', null)
      .order('dibeli_pada', { ascending: false })
      .limit(MAKS_DAFTAR)
    if (error) throw new GalatPembelian('Daftar pembelian gagal dimuat.', 500, error)

    const items      = ((data ?? []) as unknown as ItemDaftarRaw[]).filter(i => i.tagihan?.siswa && i.dibeli_pada)
    const pembayaran = await muatPembayaran(db, sekolahId, [...new Set(items.map(i => i.tagihan_id))])
    const perTagihan = new Map<string, PembayaranRaw[]>()
    for (const p of pembayaran) perTagihan.set(p.tagihan_id, [...(perTagihan.get(p.tagihan_id) ?? []), p])

    return items.map((i): PembelianBaris => {
      const bayar = perTagihan.get(i.tagihan_id) ?? []
      return {
        id: i.id, tagihan_id: i.tagihan_id,
        siswa_id: i.tagihan!.siswa!.id, siswa_nama: i.tagihan!.siswa!.nama,
        kelas_nama: i.tagihan!.siswa!.kelas?.nama ?? null, kelas_warna: i.tagihan!.siswa!.kelas?.warna ?? null,
        komponen_id: i.komponen_id, nama_komponen: i.nama_komponen,
        nominal: i.nominal, tanggal: dariDibeliPada(i.dibeli_pada!), catatan: i.catatan_pembelian,
        bulan: i.tagihan!.bulan, tahun: i.tagihan!.tahun,
        terbayar: terbayarItem(i.id, bayar),
        terkunci: kunciBaris(i.id, bayar),
      }
    })
  })
}

// ── Catat ────────────────────────────────────────────────────────────────────

/**
 * Tagihan lunas dengan tepat satu pembayaran tanpa rincian: rincian pembayaran itu dicatat
 * lebih dulu (sisa tiap komponen), seperti susulan komponen individu (lib/hitungUlangTagihan
 * susulanTagihanLunas). Tanpanya uang lama ikut terbagi ke pembelian yang baru ditambahkan.
 */
function kunciPembayaranPolos(t: TagihanRaw, pembayaran: PembayaranRaw[]): { pembayaran_id: string; alokasi: AlokasiKomponen[] } | null {
  const polos = pembayaran.filter(p => !bacaAlokasi(p.alokasi))
  if (polos.length === 0) return null
  if (polos.length > 1 || t.status !== 'lunas') throw new GalatPembelian(PESAN_POLOS, 409)

  const lain = rincianKomponen(t.total_nominal, t.tagihan_item, pembayaran.filter(p => p !== polos[0]))
  if (!lain.perKomponen) throw new GalatPembelian(PESAN_POLOS, 409)
  const alokasi = lain.komponen.filter(k => k.sisa > 0).map(k => ({
    tagihan_item_id: k.item.id, nama_komponen: k.item.nama_komponen, jumlah: k.sisa,
  }))
  const akhir = rincianKomponen(t.total_nominal, t.tagihan_item, pembayaran
    .map(p => p === polos[0] ? { ...p, alokasi } : p))
  if (!akhir.perKomponen || akhir.komponen.some(k => k.sisa > 0)) throw new GalatPembelian(PESAN_POLOS, 409)
  return { pembayaran_id: polos[0].id, alokasi }
}

async function muatTagihanBulanIni(db: SupabaseClient, sekolahId: string, siswaId: string, bulan: number, tahun: number): Promise<TagihanRaw | null> {
  const { data, error } = await db.from('tagihan').select(TAGIHAN_SELECT)
    .eq('sekolah_id', sekolahId).eq('siswa_id', siswaId).eq('bulan', bulan).eq('tahun', tahun)
    .maybeSingle()
  if (error) throw new GalatPembelian('Tagihan siswa gagal dimuat.', 500, error)
  return data as TagihanRaw | null
}

export async function catatPembelian(db: SupabaseClient, sekolahId: string, raw: unknown): Promise<HasilServer<{ id: string; tagihan_id: string }>> {
  return jalankan(async () => {
    const sekarang = new Date()
    const isian    = bacaIsianPembelianBaru(raw, sekarang)
    if (typeof isian === 'string') throw new GalatPembelian(isian, 400)

    const [siswaRes, kompRes, taRes] = await Promise.all([
      db.from('siswa').select('id, status').eq('id', isian.siswa_id).eq('sekolah_id', sekolahId).maybeSingle(),
      db.from('komponen_tagihan').select('id, nama, jenis').eq('id', isian.komponen_id).eq('sekolah_id', sekolahId).maybeSingle(),
      db.from('tahun_ajaran').select('nama').eq('sekolah_id', sekolahId).eq('is_aktif', true).maybeSingle(),
    ])
    if (siswaRes.error || kompRes.error || taRes.error) throw new GalatPembelian('Data siswa gagal dimuat.', 500, siswaRes.error ?? kompRes.error ?? taRes.error)
    const siswa = siswaRes.data as { id: string; status: string } | null
    const komp  = kompRes.data as { id: string; nama: string; jenis: string } | null
    if (!siswa) throw new GalatPembelian('Siswa tidak ditemukan.', 404)
    if (siswa.status !== 'aktif') throw new GalatPembelian('Pembelian hanya bisa dicatat untuk siswa aktif.', 409)
    if (!komp) throw new GalatPembelian('Komponen tidak ditemukan.', 404)
    if (!jenisPembelian(komp.jenis)) throw new GalatPembelian(`${komp.nama} bukan komponen per pembelian.`, 409)

    // Tagihan rutin bulan ini diterbitkan dulu kalau belum: tagihan yang terbit karena
    // pembelian akan membuat penerbitan melewati siswa ini (barisnya sudah ada)
    const { bulan, tahun } = bulanTahunWIB(sekarang)
    const tahunAjaran = (taRes.data as { nama: string } | null)?.nama ?? ''
    if (tahunAjaran) {
      const terbit = await runGenerate(db, sekolahId, tahunAjaran, bulan, tahun)
      if (!terbit.success) console.warn(`[pembelian] tagihan bulan berjalan sekolah ${sekolahId} tidak diterbitkan: ${terbit.error ?? 'tanpa keterangan'}`)
    }

    let tagihan = await muatTagihanBulanIni(db, sekolahId, siswa.id, bulan, tahun)
    let tagihanBaru = false
    if (!tagihan) {
      // Siswa tanpa paket: tagihan bulan ini berisi pembelian saja. Kelas, tahun ajaran, dan
      // jatuh tempo diisi trigger tagihan_isi_snapshot, seperti penerbitan biasa.
      const { error } = await db.from('tagihan')
        .insert({ sekolah_id: sekolahId, siswa_id: siswa.id, bulan, tahun, total_nominal: 0, status: 'belum_bayar' })
      // 23505 = tagihan bulan ini baru saja dibuat permintaan lain
      if (error && error.code !== '23505') throw new GalatPembelian('Tagihan bulan ini gagal dibuat.', 500, error)
      tagihanBaru = !error
      tagihan = await muatTagihanBulanIni(db, sekolahId, siswa.id, bulan, tahun)
      if (!tagihan) throw new GalatPembelian('Tagihan bulan ini gagal dibuat.', 500)
    }

    const terkunci = await alasanTerkunci(db, sekolahId, siswa.id, tagihan.id)
    if (terkunci) throw new GalatPembelian(terkunci, 409)

    const pembayaran = await muatPembayaran(db, sekolahId, [tagihan.id])
    const kunci      = kunciPembayaranPolos(tagihan, pembayaran)
    if (kunci) {
      const { error } = await db.from('pembayaran').update({ alokasi: kunci.alokasi })
        .eq('id', kunci.pembayaran_id).eq('sekolah_id', sekolahId)
      if (error) throw new GalatPembelian('Rincian pembayaran lama gagal dicatat.', 500, error)
    }

    const { data: item, error: eItem } = await db.from('tagihan_item').insert({
      tagihan_id: tagihan.id, komponen_id: komp.id, nama_komponen: komp.nama,
      nominal: isian.nominal, potongan: 0,
      dibeli_pada: keDibeliPada(isian.tanggal), catatan_pembelian: isian.catatan,
    }).select('id').single()
    if (eItem || !item) throw new GalatPembelian('Pembelian gagal dicatat.', 500, eItem)
    const itemId = (item as { id: string }).id

    const { data: naik, error: eTotal } = await db.from('tagihan')
      .update({ total_nominal: tagihan.total_nominal + isian.nominal })
      .eq('id', tagihan.id).eq('sekolah_id', sekolahId).eq('total_nominal', tagihan.total_nominal)
      .select('id')
    if (eTotal || (naik ?? []).length === 0) {
      await db.from('tagihan_item').delete().eq('id', itemId)
      if (tagihanBaru) await db.from('tagihan').delete().eq('id', tagihan.id).eq('total_nominal', 0)
      if (eTotal) throw new GalatPembelian('Total tagihan gagal diperbarui.', 500, eTotal)
      throw new GalatPembelian(PESAN_BERUBAH, 409)
    }
    return { id: itemId, tagihan_id: tagihan.id }
  })
}

// ── Ubah & hapus ─────────────────────────────────────────────────────────────

type ItemTagihanRaw = ItemRaw & {
  tagihan: { id: string; sekolah_id: string; siswa_id: string; total_nominal: number } | null
}

/** Baris pembelian milik sekolah ini yang belum dibayar sama sekali, beserta tagihannya */
async function muatPembelianTerbuka(db: SupabaseClient, sekolahId: string, idRaw: unknown): Promise<ItemTagihanRaw & { tagihan: NonNullable<ItemTagihanRaw['tagihan']> }> {
  const id = bacaUuid(idRaw)
  if (!id) throw new GalatPembelian('Pembelian tidak valid.', 400)
  const { data, error } = await db.from('tagihan_item')
    .select(`tagihan_id, ${ITEM_SELECT}, tagihan:tagihan_id!inner(id, sekolah_id, siswa_id, total_nominal)`)
    .eq('id', id).eq('tagihan.sekolah_id', sekolahId)
    .maybeSingle()
  if (error) throw new GalatPembelian('Pembelian gagal dimuat.', 500, error)
  const item = data as unknown as ItemTagihanRaw | null
  if (!item?.tagihan || !item.dibeli_pada) throw new GalatPembelian('Pembelian tidak ditemukan. Mungkin sudah dihapus.', 404)

  const terkunci = await alasanTerkunci(db, sekolahId, item.tagihan.siswa_id, item.tagihan.id)
    ?? kunciBaris(item.id, await muatPembayaran(db, sekolahId, [item.tagihan.id]))
  if (terkunci) throw new GalatPembelian(terkunci, 409)
  return item as ItemTagihanRaw & { tagihan: NonNullable<ItemTagihanRaw['tagihan']> }
}

async function ubahTotal(db: SupabaseClient, sekolahId: string, tagihanId: string, lama: number, baru: number): Promise<boolean> {
  if (lama === baru) return true
  const { data, error } = await db.from('tagihan').update({ total_nominal: baru })
    .eq('id', tagihanId).eq('sekolah_id', sekolahId).eq('total_nominal', lama).select('id')
  if (error) throw new GalatPembelian('Total tagihan gagal diperbarui.', 500, error)
  return (data ?? []).length > 0
}

export async function ubahPembelian(db: SupabaseClient, sekolahId: string, id: unknown, raw: unknown): Promise<HasilServer<{ id: string }>> {
  return jalankan(async () => {
    const isian = bacaIsianPembelian(raw, new Date())
    if (typeof isian === 'string') throw new GalatPembelian(isian, 400)
    const item = await muatPembelianTerbuka(db, sekolahId, id)

    const { data: diubah, error } = await db.from('tagihan_item')
      .update({ nominal: isian.nominal, dibeli_pada: keDibeliPada(isian.tanggal), catatan_pembelian: isian.catatan })
      .eq('id', item.id).eq('nominal', item.nominal)
      .select('id')
    if (error) throw new GalatPembelian('Pembelian gagal diubah.', 500, error)
    if ((diubah ?? []).length === 0) throw new GalatPembelian(PESAN_BERUBAH, 409)

    const total = item.tagihan.total_nominal
    if (!await ubahTotal(db, sekolahId, item.tagihan.id, total, total - item.nominal + isian.nominal)) {
      await db.from('tagihan_item')
        .update({ nominal: item.nominal, dibeli_pada: item.dibeli_pada, catatan_pembelian: item.catatan_pembelian })
        .eq('id', item.id)
      throw new GalatPembelian(PESAN_BERUBAH, 409)
    }
    return { id: item.id }
  })
}

export async function hapusPembelian(db: SupabaseClient, sekolahId: string, id: unknown): Promise<HasilServer<{ id: string }>> {
  return jalankan(async () => {
    const item  = await muatPembelianTerbuka(db, sekolahId, id)
    const total = item.tagihan.total_nominal
    // Total dulu: kalau rincian gagal dihapus, totalnya dikembalikan. Sebaliknya (rincian
    // hilang, total tetap) menagih uang tanpa rincian.
    if (!await ubahTotal(db, sekolahId, item.tagihan.id, total, Math.max(0, total - item.nominal))) {
      throw new GalatPembelian(PESAN_BERUBAH, 409)
    }
    const { error } = await db.from('tagihan_item').delete().eq('id', item.id)
    if (error) {
      await ubahTotal(db, sekolahId, item.tagihan.id, Math.max(0, total - item.nominal), total)
      throw new GalatPembelian('Pembelian gagal dihapus.', 500, error)
    }
    return { id: item.id }
  })
}
