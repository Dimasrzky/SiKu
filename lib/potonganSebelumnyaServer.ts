import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilPerPotong, ambilSemua } from './ambilSemua'
import type { PotonganBeasiswa } from './hitungUlangTagihan'
import { periodeIndex } from './komponenTagihan'
import { bacaSiswaIds } from './pengingat/permintaan'
import { bulanTahunWIB } from './pengingat/waktu'
import {
  usulanPotongan, type BarisPotongan, type HasilPotongan, type PilihanPotongan, type SaringPotongan,
} from './potonganSebelumnya'
import { berlakuDiBulan, KOLOM_MASA, type MasaPotongan } from './masaPotongan'
import { tagihanBukti } from './rincianKomponen'
import { labelBulan, SUMBER_INPUT_MANUAL } from './tunggakanAwal'

// Potongan untuk tagihan bulan-bulan sebelumnya (aturannya di lib/potonganSebelumnya) di sisi
// server. Dipanggil /api/tagihan/potongan-sebelumnya dengan klien service role, jadi setiap
// query dibatasi ke sekolah pemanggil (sekolah_id, atau id yang sudah disaring dengannya).
// Khusus server — jangan diimpor dari komponen 'use client'.

type DbGalat = { code?: string; message?: string }

/** Galat yang pesannya aman ditampilkan; rincian dari database hanya masuk log server */
class GalatPotongan extends Error {
  status: number
  constructor(pesan: string, status = 500, sebab?: DbGalat | null) {
    super(pesan)
    this.status = status
    if (sebab) console.error(`[potongan-sebelumnya] ${pesan} — ${sebab.code ?? ''} ${sebab.message ?? ''}`)
  }
}

/** Transaksi online yang belum selesai masih bisa dibayar selama ini (lib/ipaymu: 24 jam, ditambah jeda notifikasinya) */
const MASA_TRANSAKSI_MS = 25 * 3_600_000

/** Tabel yang belum tentu ada di semua skema — ketiadaannya bukan kegagalan */
const tabelTidakAda = (e: DbGalat): boolean =>
  e.code === 'PGRST205' || e.code === '42P01' || (e.message ?? '').includes('Could not find the table')

type BeasiswaRaw = {
  id: string; jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
  beasiswa_komponen: { komponen_id: string }[]
}
type ItemRaw = {
  id: string; komponen_id: string | null; nama_komponen: string; nominal: number; potongan: number
  /** Terisi = baris pembelian: tidak pernah dipotong (potonganPerKomponen) */
  dibeli_pada: string | null
  komponen: { jenis: string } | null
}
type TagihanRaw = {
  id: string; siswa_id: string; bulan: number; tahun: number; total_nominal: number
  tagihan_item: ItemRaw[]
  siswa: { nama: string; kelas: { nama: string } | null } | null
}

/** Baris yang ditampilkan ditambah yang dibutuhkan untuk menuliskannya */
interface BarisServer extends BarisPotongan {
  potonganLama: number
  potonganBaru: number
  totalLama:    number
}

async function muatBaris(db: SupabaseClient, sekolahId: string, saring: SaringPotongan): Promise<BarisServer[]> {
  const beasiswaRes = await ambilSemua<BeasiswaRaw>((dari, sampai) => db
    .from('beasiswa')
    .select('id, jenis_potongan, persen, nominal, beasiswa_komponen(komponen_id)')
    .eq('sekolah_id', sekolahId)
    .order('id').range(dari, sampai))
  if (beasiswaRes.error) throw new GalatPotongan('Data potongan gagal dimuat.', 500, beasiswaRes.error)
  const beasiswa = new Map(beasiswaRes.data.map((b): [string, PotonganBeasiswa] => [b.id, {
    jenis_potongan: b.jenis_potongan, persen: b.persen, nominal: b.nominal,
    komponen_ids: new Set(b.beasiswa_komponen.map(bk => bk.komponen_id)),
  }]))

  // Semua penerima: tiap tagihan memakai potongan yang berlaku di bulan tagihannya
  // (lib/masaPotongan), sama dengan penerbitan dan hitung ulang
  const penerimaRes = await ambilPerPotong<{ siswa_id: string; beasiswa_id: string } & MasaPotongan>([...beasiswa.keys()], (ids, dari, sampai) => db
    .from('beasiswa_siswa')
    .select(`id, siswa_id, beasiswa_id, ${KOLOM_MASA}`)
    .in('beasiswa_id', ids)
    .order('id').range(dari, sampai))
  if (penerimaRes.error) throw new GalatPotongan('Data penerima potongan gagal dimuat.', 500, penerimaRes.error)

  const hanyaSiswa = saring.siswa_ids ? new Set(saring.siswa_ids) : null
  type PotonganBermasa = { potongan: PotonganBeasiswa; masa: MasaPotongan }
  const perSiswa   = new Map<string, PotonganBermasa[]>()
  for (const p of penerimaRes.data) {
    const b = beasiswa.get(p.beasiswa_id)
    if (!b || (hanyaSiswa && !hanyaSiswa.has(p.siswa_id))) continue
    perSiswa.set(p.siswa_id, [...(perSiswa.get(p.siswa_id) ?? []), { potongan: b, masa: p }])
  }

  const tagihanRes = await ambilPerPotong<TagihanRaw>([...perSiswa.keys()], (ids, dari, sampai) => db
    .from('tagihan')
    .select('id, siswa_id, bulan, tahun, total_nominal, tagihan_item(id, komponen_id, nama_komponen, nominal, potongan, dibeli_pada, komponen:komponen_id(jenis)), siswa:siswa_id(nama, kelas:kelas_id(nama))')
    .eq('sekolah_id', sekolahId)
    .in('siswa_id', ids)
    .neq('status', 'lunas')
    .neq('sumber', SUMBER_INPUT_MANUAL)
    .order('id').range(dari, sampai))
  if (tagihanRes.error) throw new GalatPotongan('Data tagihan gagal dimuat.', 500, tagihanRes.error)

  // Bulan berjalan (kalender WIB) disesuaikan hitung ulang, bukan di sini
  const kini       = bulanTahunWIB(new Date())
  const periodeIni = periodeIndex(kini.bulan, kini.tahun)
  const tagihan    = tagihanRes.data.filter(t => periodeIndex(t.bulan, t.tahun) < periodeIni)
  if (tagihan.length === 0) return []

  const ids = tagihan.map(t => t.id)
  const [bayarRes, buktiRes, trxRes] = await Promise.all([
    ambilPerPotong<{ tagihan_id: string; jumlah: number; alokasi: unknown }>(ids, (p, dari, sampai) => db
      .from('pembayaran')
      .select('id, tagihan_id, jumlah, alokasi')
      .in('tagihan_id', p)
      .order('id').range(dari, sampai)),
    ambilSemua<{ tagihan_id: string; pilihan: unknown }>((dari, sampai) => db
      .from('verifikasi_pembayaran')
      .select('id, tagihan_id, pilihan')
      .eq('sekolah_id', sekolahId).eq('status', 'menunggu')
      .order('id').range(dari, sampai)),
    ambilPerPotong<{ tagihan_id: string; updated_at: string | null }>(ids, (p, dari, sampai) => db
      .from('payment_gateway_trx')
      .select('id, tagihan_id, updated_at')
      .in('tagihan_id', p).eq('status', 'pending')
      .order('id').range(dari, sampai)),
  ])
  const galat = bayarRes.error ?? buktiRes.error ?? (trxRes.error && !tabelTidakAda(trxRes.error) ? trxRes.error : null)
  if (galat) throw new GalatPotongan('Data pembayaran gagal dimuat.', 500, galat)

  const pembayaran = new Map<string, { jumlah: number; alokasi: unknown }[]>()
  for (const p of bayarRes.data) pembayaran.set(p.tagihan_id, [...(pembayaran.get(p.tagihan_id) ?? []), p])
  const adaBukti = new Set(buktiRes.data.flatMap(tagihanBukti))
  const adaTrx   = new Set(trxRes.data
    .filter(t => !t.updated_at || Date.now() - new Date(t.updated_at).getTime() < MASA_TRANSAKSI_MS)
    .map(t => t.tagihan_id))

  const hanyaKomponen = saring.komponen_ids ? new Set(saring.komponen_ids) : null
  const baris = tagihan.flatMap((t): BarisServer[] => {
    const bayar  = pembayaran.get(t.id) ?? []
    const berlaku = (perSiswa.get(t.siswa_id) ?? []).filter(p => berlakuDiBulan(p.masa, t.bulan, t.tahun))
    const { utuh, usulan } = usulanPotongan(t.total_nominal, t.tagihan_item ?? [], bayar, berlaku.map(p => p.potongan))
    // Komponen yang dipotong potongan berentang bulan: bendahara sudah memilih bulannya sendiri
    const dariRentang = new Set(berlaku.filter(p => p.masa.berlaku_mulai).flatMap(p => [...p.potongan.komponen_ids]))
    const terkunci = adaBukti.has(t.id) ? 'Ada bukti transfer yang menunggu verifikasi'
      : adaTrx.has(t.id) ? 'Wali sedang membayar online'
      : !utuh ? (bayar.length > 0 ? 'Pembayarannya belum tercatat per komponen' : 'Rincian tagihannya tidak sama dengan totalnya')
      : null
    return usulan
      .filter(u => !hanyaKomponen || hanyaKomponen.has(u.item.komponen_id ?? ''))
      .map(u => ({
        tagihan_item_id: u.item.id, tagihan_id: t.id, siswa_id: t.siswa_id,
        siswa_nama: t.siswa?.nama ?? '—', kelas_nama: t.siswa?.kelas?.nama ?? null,
        bulan: t.bulan, tahun: t.tahun,
        nama_komponen: u.item.nama_komponen, jenis: u.item.komponen?.jenis ?? '',
        harga: u.item.nominal - u.item.potongan, hargaBaru: u.item.nominal - u.potongan,
        terbayar: u.terbayar, terkunci,
        dariRentang: dariRentang.has(u.item.komponen_id ?? ''),
        potonganLama: u.item.potongan, potonganBaru: u.potongan, totalLama: t.total_nominal,
      }))
  })
  return baris.sort((a, b) => a.siswa_nama.localeCompare(b.siswa_nama, 'id')
    || a.siswa_id.localeCompare(b.siswa_id)
    || periodeIndex(a.bulan, a.tahun) - periodeIndex(b.bulan, b.tahun)
    || a.nama_komponen.localeCompare(b.nama_komponen, 'id'))
}

/**
 * Tulis potongan satu tagihan: rinciannya dulu, lalu totalnya. Tiap penulisan hanya berlaku
 * kalau nilainya masih sama dengan saat dibaca; kalau gagal di tengah, rincian yang sudah
 * tertulis dikembalikan — rincian yang tidak menjumlah ke total tidak bisa dibayar per komponen.
 */
async function tulisTagihan(db: SupabaseClient, sekolahId: string, baris: BarisServer[]) {
  const { tagihan_id, totalLama, siswa_nama } = baris[0]
  const nama    = `${labelBulan(baris[0])} ${siswa_nama}`
  const tertulis: BarisServer[] = []

  const batalkan = async (sebab: DbGalat | null): Promise<never> => {
    let pulih = true
    for (const b of tertulis) {
      const { error } = await db.from('tagihan_item').update({ potongan: b.potonganLama })
        .eq('id', b.tagihan_item_id).eq('tagihan_id', tagihan_id).eq('potongan', b.potonganBaru)
      if (error) {
        pulih = false
        console.error(`[potongan-sebelumnya] rincian ${b.tagihan_item_id} gagal dikembalikan — ${error.code} ${error.message}`)
      }
    }
    if (!pulih) throw new GalatPotongan(`Potongan ${nama} tersimpan sebagian. Hubungi tim SiKu untuk memeriksanya.`, 500, sebab)
    if (sebab) throw new GalatPotongan(`Potongan ${nama} gagal disimpan.`, 500, sebab)
    throw new GalatPotongan(`Tagihan ${nama} baru saja berubah. Periksa lagi daftarnya.`, 409)
  }

  for (const b of baris) {
    const { data, error } = await db.from('tagihan_item').update({ potongan: b.potonganBaru })
      .eq('id', b.tagihan_item_id).eq('tagihan_id', tagihan_id).eq('potongan', b.potonganLama).select('id')
    if (error || !data?.length) return batalkan(error)
    tertulis.push(b)
  }
  // Status tagihan dihitung ulang database dari total yang baru
  const total = totalLama - baris.reduce((s, b) => s + b.potonganBaru - b.potonganLama, 0)
  const { data, error } = await db.from('tagihan').update({ total_nominal: total })
    .eq('id', tagihan_id).eq('sekolah_id', sekolahId).eq('total_nominal', totalLama).neq('status', 'lunas').select('id')
  if (error || !data?.length) return batalkan(error)
}

// ── Pintu masuk ──────────────────────────────────────────────────────────────

export type HasilServer<T> = { data: T; error: null } | { data: null; error: string; status: number }

function keHasil(e: unknown): { data: null; error: string; status: number } {
  if (e instanceof GalatPotongan) return { data: null, error: e.message, status: e.status }
  console.error('[potongan-sebelumnya] galat tak terduga:', e)
  return { data: null, error: 'Terjadi kesalahan pada server.', status: 500 }
}

const MAKS_PILIHAN = 2000

function bacaPilihan(raw: unknown): PilihanPotongan[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAKS_PILIHAN) return null
  const hasil = new Map<string, PilihanPotongan>()
  for (const p of raw as unknown[]) {
    if (!p || typeof p !== 'object') return null
    const { tagihan_item_id, harga_baru } = p as Record<string, unknown>
    if (typeof tagihan_item_id !== 'string' || !Number.isInteger(harga_baru)) return null
    hasil.set(tagihan_item_id, { tagihan_item_id, harga_baru: harga_baru as number })
  }
  return hasil.size === raw.length ? [...hasil.values()] : null
}

/** Komponen di tagihan bulan sebelumnya yang bisa dipotong; tidak menulis apa pun */
export async function periksaPotonganSebelumnya(
  db: SupabaseClient, sekolahId: string, body: { siswa_ids?: unknown; komponen_ids?: unknown },
): Promise<HasilServer<BarisPotongan[]>> {
  const saring: SaringPotongan = {}
  for (const kunci of ['siswa_ids', 'komponen_ids'] as const) {
    if (body[kunci] === undefined) continue
    const ids = bacaSiswaIds(body[kunci], MAKS_PILIHAN)
    if (!ids) return { data: null, error: 'Permintaan tidak valid.', status: 400 }
    saring[kunci] = ids
  }
  try {
    const baris = await muatBaris(db, sekolahId, saring)
    return {
      data: baris.map(b => ({
        tagihan_item_id: b.tagihan_item_id, tagihan_id: b.tagihan_id, siswa_id: b.siswa_id,
        siswa_nama: b.siswa_nama, kelas_nama: b.kelas_nama, bulan: b.bulan, tahun: b.tahun,
        nama_komponen: b.nama_komponen, jenis: b.jenis, harga: b.harga, hargaBaru: b.hargaBaru,
        terbayar: b.terbayar, terkunci: b.terkunci, dariRentang: b.dariRentang,
      })),
      error: null,
    }
  } catch (e) {
    return keHasil(e)
  }
}

/**
 * Terapkan potongan ke komponen yang dipilih. Semuanya dihitung ulang dari database; satu
 * saja yang berbeda dari yang dilihat bendahara menolak seluruh permintaan sebelum menulis.
 */
export async function terapkanPotonganSebelumnya(
  db: SupabaseClient, sekolahId: string, pilihanRaw: unknown,
): Promise<HasilServer<HasilPotongan>> {
  const pilihan = bacaPilihan(pilihanRaw)
  if (!pilihan) return { data: null, error: 'Pilihan tidak valid.', status: 400 }

  const hasil: HasilPotongan = { komponen: 0, tagihan: 0 }
  try {
    const perItem = new Map((await muatBaris(db, sekolahId, {})).map(b => [b.tagihan_item_id, b]))
    const perTagihan = new Map<string, BarisServer[]>()
    for (const p of pilihan) {
      const b = perItem.get(p.tagihan_item_id)
      if (!b || b.terkunci || b.hargaBaru !== p.harga_baru) {
        throw new GalatPotongan('Ada tagihan atau potongan yang berubah sejak daftar ini dibuka. Periksa lagi daftarnya.', 409)
      }
      perTagihan.set(b.tagihan_id, [...(perTagihan.get(b.tagihan_id) ?? []), b])
    }
    for (const baris of perTagihan.values()) {
      await tulisTagihan(db, sekolahId, baris)
      hasil.tagihan  += 1
      hasil.komponen += baris.length
    }
    return { data: hasil, error: null }
  } catch (e) {
    const gagal = keHasil(e)
    return hasil.tagihan > 0
      ? { ...gagal, error: `${gagal.error} ${hasil.tagihan} tagihan lain sudah dipotong.` }
      : gagal
  }
}
