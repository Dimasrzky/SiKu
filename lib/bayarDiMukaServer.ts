import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilSemua } from './ambilSemua'
import {
  idTagihanBaru, tagihanBelumAda, type BulanDiMuka, type DataDiMuka, type PembayaranDiMuka, type SimpanDiMuka,
} from './bayarDiMuka'
import { rancangRincianSiswa, type KomponenTerbit } from './generateTagihan'
import type { PotonganBeasiswa } from './hitungUlangTagihan'
import { periodeDariISO, periodeIndex } from './komponenTagihan'
import { berlakuDiBulan, KOLOM_MASA, type MasaPotongan } from './masaPotongan'
import { belumTiba } from './metrikLaporan'
import { bacaSiswaIds } from './pengingat/permintaan'
import { bulanTahunWIB } from './pengingat/waktu'
import { bacaPilihan, bagiKeTagihan, pilihanPersis, rincianKomponen, unitBayar } from './rincianKomponen'
import { muatTertagih } from './tagihanTertagih'
import { labelBulan } from './tunggakanAwal'

// Bayar di muka (aturannya di lib/bayarDiMuka) di sisi server. Dipanggil
// /api/tagihan/bayar-di-muka dengan klien service role, jadi setiap query dibatasi ke
// sekolah pemanggil (sekolah_id, atau id yang sudah disaring dengannya).
// Khusus server — jangan diimpor dari komponen 'use client'.

type DbGalat = { code?: string; message?: string }

/** Galat yang pesannya aman ditampilkan; rincian dari database hanya masuk log server */
class GalatDiMuka extends Error {
  status: number
  constructor(pesan: string, status = 500, sebab?: DbGalat | null) {
    super(pesan)
    this.status = status
    if (sebab) console.error(`[bayar-di-muka] ${pesan} — ${sebab.code ?? ''} ${sebab.message ?? ''}`)
  }
}

const PESAN_BERUBAH = 'Tagihan atau harganya berubah sejak siswa ini dipilih. Pilih lagi siswanya, lalu ulangi.'

type KomponenEmbed = { nama: string; jenis: string; kelas_warna: string | null } | null
type ItemRaw = {
  id: string; nama_komponen: string; nominal: number; potongan: number
  komponen: { kelas_warna: string | null } | null
}
type TagihanRaw = {
  id: string; bulan: number; tahun: number; jatuh_tempo: string | null; total_nominal: number; status: string
  tagihan_item: ItemRaw[]
}
type BayarRaw = {
  id: string; tagihan_id: string; jumlah: number; alokasi: unknown; metode: string | null
  tanggal_bayar: string; sumber: string | null; gateway_trx_id: string | null
}

const SELECT_BAYAR = 'id, tagihan_id, jumlah, alokasi, metode, tanggal_bayar, sumber, gateway_trx_id'

/** Uang yang dibayar wali lewat SiKu bukan catatan bendahara */
const dariWali = (p: Pick<BayarRaw, 'sumber' | 'gateway_trx_id'>): boolean =>
  p.sumber === 'gateway' || p.sumber === 'manual_transfer' || !!p.gateway_trx_id

/** Komponen tagihan yang akan dibuat, per id tagihan sementara */
type RancanganBaru = { bulan: number; tahun: number; komponen: KomponenTerbit[]; potongan: number[]; total: number }

interface Konteks {
  siswa:      { id: string; kelas_id: string | null }
  bulan:      BulanDiMuka[]
  rancangan:  Map<string, RancanganBaru>
  tanpaPaket: boolean
}

/** Bulan sesudah bulan berjalan sampai akhir tahun ajaran aktif, dengan atau tanpa tagihan */
async function muatKonteks(db: SupabaseClient, sekolahId: string, siswaId: string, sekarang: Date): Promise<Konteks> {
  const [siswaRes, taRes] = await Promise.all([
    db.from('siswa').select('id, kelas_id, status').eq('id', siswaId).eq('sekolah_id', sekolahId).maybeSingle(),
    db.from('tahun_ajaran').select('nama, tanggal_mulai, tanggal_selesai').eq('sekolah_id', sekolahId).eq('is_aktif', true).maybeSingle(),
  ])
  if (siswaRes.error || taRes.error) throw new GalatDiMuka('Data siswa gagal dimuat.', 500, siswaRes.error ?? taRes.error)
  const siswa = siswaRes.data as { id: string; kelas_id: string | null; status: string } | null
  if (!siswa) throw new GalatDiMuka('Siswa tidak ditemukan.', 404)
  const ta = taRes.data as { nama: string; tanggal_mulai: string; tanggal_selesai: string } | null

  const kini    = bulanTahunWIB(sekarang)
  // Sebelum tahun ajaran mulai (masa libur), bulan pertamanya bulan mulainya
  const awal    = ta ? Math.max(periodeIndex(kini.bulan, kini.tahun) + 1, periodeDariISO(ta.tanggal_mulai)) : 0
  const akhir   = ta ? periodeDariISO(ta.tanggal_selesai) : -1
  const jendela: { bulan: number; tahun: number }[] = []
  for (let p = awal; p <= akhir; p++) {
    const tahun = Math.floor((p - 1) / 12)
    jendela.push({ bulan: p - tahun * 12, tahun })
  }
  if (!ta || jendela.length === 0 || siswa.status !== 'aktif') {
    return { siswa, bulan: [], rancangan: new Map(), tanpaPaket: false }
  }

  const [paketRes, individuRes, beasiswaRes, tagihanRes] = await Promise.all([
    db.from('paket')
      .select('paket_kelas(kelas_id), paket_komponen(komponen_id, nominal, komponen:komponen_id(nama, jenis, kelas_warna))')
      .eq('sekolah_id', sekolahId).eq('tahun_ajaran', ta.nama).limit(200),
    db.from('siswa_komponen_individu')
      .select('komponen_id, nominal, komponen:komponen_id(nama, jenis, kelas_warna)')
      .eq('siswa_id', siswa.id).eq('sekolah_id', sekolahId).limit(200),
    db.from('beasiswa_siswa')
      .select(`${KOLOM_MASA}, beasiswa:beasiswa_id(jenis_potongan, persen, nominal, beasiswa_komponen(komponen_id))`)
      .eq('siswa_id', siswa.id).limit(200),
    ambilSemua<TagihanRaw>((dari, sampai) => db.from('tagihan')
      .select('id, bulan, tahun, jatuh_tempo, total_nominal, status, tagihan_item(id, nama_komponen, nominal, potongan, komponen:komponen_id(kelas_warna))')
      .eq('sekolah_id', sekolahId).eq('siswa_id', siswa.id)
      .order('id').range(dari, sampai)),
  ])
  const galat = paketRes.error ?? individuRes.error ?? beasiswaRes.error ?? tagihanRes.error
  if (galat) throw new GalatDiMuka('Data tagihan siswa gagal dimuat.', 500, galat)

  const tagihanDepan = tagihanRes.data.filter(t => belumTiba(t, sekarang))
  const bayarRes = tagihanDepan.length > 0
    ? await db.from('pembayaran').select(SELECT_BAYAR)
        .in('tagihan_id', tagihanDepan.map(t => t.id)).order('tanggal_bayar').limit(1000)
    : { data: [], error: null }
  if (bayarRes.error) throw new GalatDiMuka('Data pembayaran gagal dimuat.', 500, bayarRes.error)
  const bayar = (bayarRes.data ?? []) as BayarRaw[]

  type BarisKomponen = { komponen_id: string; nominal: number; komponen: KomponenEmbed }
  const warna = new Map<string, string | null>()
  const keKomponen = (daftar: BarisKomponen[]): KomponenTerbit[] => daftar.flatMap(k => {
    if (!k.komponen) return []
    warna.set(k.komponen_id, k.komponen.kelas_warna)
    return [{ komponen_id: k.komponen_id, nominal: k.nominal, nama: k.komponen.nama, jenis: k.komponen.jenis }]
  })
  const paketKelas = ((paketRes.data ?? []) as unknown as { paket_kelas: { kelas_id: string }[]; paket_komponen: BarisKomponen[] }[])
    .find(p => p.paket_kelas.some(pk => pk.kelas_id === siswa.kelas_id))
  const paket    = paketKelas ? keKomponen(paketKelas.paket_komponen) : []
  const individu = keKomponen((individuRes.data ?? []) as unknown as BarisKomponen[])

  type BeasiswaRaw = MasaPotongan & {
    beasiswa: { jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null; beasiswa_komponen: { komponen_id: string }[] } | null
  }
  /** Potongan yang berlaku di bulan tagihan itu (lib/masaPotongan) */
  const potonganPada = (b: { bulan: number; tahun: number }): PotonganBeasiswa[] => {
    return ((beasiswaRes.data ?? []) as unknown as BeasiswaRaw[])
      .filter(r => berlakuDiBulan(r, b.bulan, b.tahun))
      .flatMap(r => r.beasiswa ? [{
        jenis_potongan: r.beasiswa.jenis_potongan, persen: r.beasiswa.persen, nominal: r.beasiswa.nominal,
        komponen_ids: new Set(r.beasiswa.beasiswa_komponen.map(bk => bk.komponen_id)),
      }] : [])
  }

  const rancangan = new Map<string, RancanganBaru>()
  const bulan = jendela.flatMap((b): BulanDiMuka[] => {
    const ada = tagihanDepan.find(t => t.bulan === b.bulan && t.tahun === b.tahun)
    if (ada) {
      const milik = bayar.filter(p => p.tagihan_id === ada.id)
      return [{
        ...ada, tagihan_item: ada.tagihan_item ?? [], is_alumni: false,
        terbayar:   milik.reduce((s, p) => s + p.jumlah, 0),
        rincian:    rincianKomponen(ada.total_nominal, ada.tagihan_item ?? [], milik),
        pembayaran: milik.map((p): PembayaranDiMuka => ({
          id: p.id, jumlah: p.jumlah, metode: p.metode ?? '', tanggal_bayar: p.tanggal_bayar, bisaBatal: !dariWali(p),
        })),
      }]
    }
    if (!paketKelas) return []
    // Tanpa tahun ajaran, hanya komponen bulanan yang ditagihkan. Yang per semester dan
    // sekali bayar masuk saat bulannya tiba, seperti penerbitan biasa.
    const r = rancangRincianSiswa({
      siswaId: siswa.id, bulan: b.bulan, tahun: b.tahun, paket, individu,
      beasiswa: potonganPada(b), ta: null, riwayat: new Map(),
    })
    const total = r.komponen.reduce((s, k, i) => s + k.nominal - r.potongan[i], 0)
    // Rp 0 karena beasiswa penuh: tidak ada yang perlu dibayar
    if (!Number.isFinite(total) || total <= 0) return []
    const id = idTagihanBaru(b)
    rancangan.set(id, { ...b, komponen: r.komponen, potongan: r.potongan, total })
    const items = r.komponen.map((k, i) => ({
      id: k.komponen_id, nama_komponen: k.nama, nominal: k.nominal, potongan: r.potongan[i],
      komponen: { kelas_warna: warna.get(k.komponen_id) ?? null },
    }))
    return [{
      id, ...b, jatuh_tempo: null, total_nominal: total, status: 'belum_bayar', is_alumni: false,
      terbayar: 0, tagihan_item: items, rincian: rincianKomponen(total, items, []), pembayaran: [],
    }]
  })
  return { siswa, bulan, rancangan, tanpaPaket: !paketKelas }
}

// ── Penyimpanan ──────────────────────────────────────────────────────────────

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/
const METODE: readonly string[] = ['tunai', 'transfer', 'qris']

function bacaIsian(body: unknown): SimpanDiMuka | null {
  if (!body || typeof body !== 'object') return null
  const r       = body as Record<string, unknown>
  const siswa   = bacaSiswaIds([r.siswa_id], 1)
  const pilihan = bacaPilihan(r.pilihan)
  if (!siswa || !pilihan) return null
  if (!Number.isInteger(r.jumlah) || (r.jumlah as number) <= 0 || !Number.isInteger(r.batas)) return null
  if (typeof r.tanggal !== 'string' || !POLA_TANGGAL.test(r.tanggal)) return null
  // 31 Februari dibaca JavaScript sebagai 3 Maret
  const tanggal = new Date(`${r.tanggal}T00:00:00Z`)
  if (Number.isNaN(tanggal.getTime()) || tanggal.toISOString().slice(0, 10) !== r.tanggal) return null
  if (typeof r.metode !== 'string' || !METODE.includes(r.metode)) return null
  return {
    siswa_id: siswa[0], pilihan, jumlah: r.jumlah as number, batas: r.batas as number, tanggal: r.tanggal,
    metode: r.metode as SimpanDiMuka['metode'],
    catatan: typeof r.catatan === 'string' ? r.catatan.trim().slice(0, 500) : '',
  }
}

/** Hapus yang baru dibuat permintaan ini; yang gagal dihapus hanya bisa dicatat di log */
async function urungkan(db: SupabaseClient, sekolahId: string, pembayaranIds: string[], tagihanIds: string[]): Promise<boolean> {
  let bersih = true
  const catat = (apa: string, error: DbGalat | null) => {
    if (!error) return
    bersih = false
    console.error(`[bayar-di-muka] ${apa} gagal diurungkan — ${error.code ?? ''} ${error.message ?? ''}`)
  }
  if (pembayaranIds.length > 0) {
    catat('pembayaran', (await db.from('pembayaran').delete().in('id', pembayaranIds).eq('sekolah_id', sekolahId)).error)
    // Tagihan yang pembayarannya masih ada tidak boleh hilang
    if (!bersih) return false
  }
  if (tagihanIds.length > 0) {
    catat('rincian tagihan', (await db.from('tagihan_item').delete().in('tagihan_id', tagihanIds)).error)
    catat('tagihan', (await db.from('tagihan').delete().in('id', tagihanIds).eq('sekolah_id', sekolahId)).error)
  }
  return bersih
}

async function simpan(
  db: SupabaseClient, sekolahId: string, userId: string, isian: SimpanDiMuka, sekarang: Date,
): Promise<{ bulan: number; pembayaranIds: string[] }> {
  const k    = await muatKonteks(db, sekolahId, isian.siswa_id, sekarang)
  const kini = bulanTahunWIB(sekarang)

  // Satu pembayaran boleh mencakup tagihan yang sudah terbit dan bulan depan sekaligus,
  // dibagi dengan aturan yang sama dengan Catat Pembayaran: bulan terlama dulu
  const { data: iniRow, error: eIni } = await db.from('tagihan').select('id')
    .eq('sekolah_id', sekolahId).eq('siswa_id', k.siswa.id).eq('bulan', kini.bulan).eq('tahun', kini.tahun).maybeSingle()
  if (eIni) throw new GalatDiMuka('Data tagihan siswa gagal dimuat.', 500, eIni)
  const terbit = await muatTertagih(db, {
    id: (iniRow as { id: string } | null)?.id ?? '', siswa_id: k.siswa.id, sekolah_id: sekolahId, ...kini,
  }, sekarang)
  if (!terbit.data) throw new GalatDiMuka(terbit.error ?? 'Data tagihan siswa gagal dimuat.')

  const semua   = [...terbit.data.daftar, ...k.bulan]
  const dipilih = pilihanPersis(unitBayar(semua), isian.pilihan)
  if (!dipilih || dipilih.reduce((s, u) => s + u.sisa, 0) !== isian.batas) throw new GalatDiMuka(PESAN_BERUBAH, 409)
  if (isian.jumlah > isian.batas) throw new GalatDiMuka('Jumlah melebihi sisa yang dicentang.', 400)
  const bagian = bagiKeTagihan(dipilih, isian.jumlah)

  // Hanya bulan yang benar-benar menerima uang yang dibuatkan tagihan
  const dibuat     = new Map<string, string>()
  const itemBaru   = new Map<string, Map<string, string>>()
  const tagihanIds = (): string[] => [...dibuat.values()]
  const gagal = async (pesan: string, status: number, sebab: DbGalat | null, bayarIds: string[] = []): Promise<never> => {
    const bersih = await urungkan(db, sekolahId, bayarIds, tagihanIds())
    if (!bersih) throw new GalatDiMuka('Pembayaran tersimpan sebagian. Jangan diulangi — hubungi tim SiKu untuk memeriksanya.', 500, sebab)
    throw new GalatDiMuka(pesan, status, sebab)
  }

  for (const b of bagian) {
    if (!tagihanBelumAda(b.tagihan_id)) continue
    const r = k.rancangan.get(b.tagihan_id)
    if (!r) return gagal(PESAN_BERUBAH, 409, null)
    // Kelas, tahun ajaran, dan jatuh temponya diisi trigger tagihan_isi_snapshot, sama
    // dengan penerbitan biasa
    const { data, error } = await db.from('tagihan').insert({
      sekolah_id: sekolahId, siswa_id: k.siswa.id, bulan: r.bulan, tahun: r.tahun,
      total_nominal: r.total, status: 'belum_bayar',
    }).select('id').single()
    if (error || !data) {
      // 23505: klik ganda atau bendahara lain sudah membuat bulan itu lebih dulu
      return error?.code === '23505'
        ? gagal(PESAN_BERUBAH, 409, null)
        : gagal(`Tagihan ${labelBulan(r)} gagal dibuat.`, 500, error)
    }
    const tagihanId = (data as { id: string }).id
    dibuat.set(b.tagihan_id, tagihanId)

    const { data: items, error: eItem } = await db.from('tagihan_item').insert(r.komponen.map((c, i) => ({
      tagihan_id: tagihanId, komponen_id: c.komponen_id, nama_komponen: c.nama, nominal: c.nominal, potongan: r.potongan[i],
    }))).select('id, komponen_id')
    const peta = new Map(((items ?? []) as { id: string; komponen_id: string }[]).map(i => [i.komponen_id, i.id]))
    if (eItem || peta.size !== r.komponen.length) return gagal(`Rincian tagihan ${labelBulan(r)} gagal dibuat.`, 500, eItem)
    itemBaru.set(b.tagihan_id, peta)
  }

  // Satu perintah untuk semua bulan, supaya tidak ada yang tercatat separuh
  const { data: tersimpan, error: eBayar } = await db.from('pembayaran').insert(bagian.map(b => {
    const peta = itemBaru.get(b.tagihan_id)
    return {
      sekolah_id:    sekolahId,
      tagihan_id:    dibuat.get(b.tagihan_id) ?? b.tagihan_id,
      siswa_id:      k.siswa.id,
      jumlah:        b.jumlah,
      alokasi:       b.alokasi?.map(a => ({ ...a, tagihan_item_id: peta?.get(a.tagihan_item_id) ?? a.tagihan_item_id })) ?? null,
      metode:        isian.metode,
      tanggal_bayar: new Date(isian.tanggal).toISOString(),
      catatan:       isian.catatan || null,
      status:        'terkonfirmasi',
      created_by:    userId,
    }
  })).select('id, tagihan_id')
  const baris = (tersimpan ?? []) as { id: string; tagihan_id: string }[]
  if (eBayar || baris.length !== bagian.length) return gagal('Pembayaran gagal disimpan.', 500, eBayar, baris.map(p => p.id))

  // Dua permintaan bersamaan sama-sama melihat komponennya belum dibayar. Yang membuat
  // salah satunya lebih bayar dibatalkan, bukan dibiarkan tercatat dua kali.
  const ids = [...new Set(baris.map(p => p.tagihan_id))]
  const [tagihanCek, bayarCek] = await Promise.all([
    db.from('tagihan').select('id, total_nominal, tagihan_item(id, nama_komponen, nominal, potongan)').in('id', ids).limit(200),
    db.from('pembayaran').select('id, tagihan_id, jumlah, alokasi').in('tagihan_id', ids).limit(1000),
  ])
  const bayarIds = baris.map(p => p.id)
  if (tagihanCek.error || bayarCek.error) {
    return gagal('Pembayaran gagal diperiksa, jadi tidak disimpan. Coba lagi.', 500, tagihanCek.error ?? bayarCek.error, bayarIds)
  }
  const lebihBayar = ((tagihanCek.data ?? []) as { id: string; total_nominal: number; tagihan_item: ItemRaw[] }[]).some(t => {
    const milik = ((bayarCek.data ?? []) as { tagihan_id: string; jumlah: number; alokasi: unknown }[]).filter(p => p.tagihan_id === t.id)
    return milik.reduce((s, p) => s + p.jumlah, 0) > t.total_nominal
      || rincianKomponen(t.total_nominal, t.tagihan_item ?? [], milik).komponen.some(c => c.terbayar > c.bersih)
  })
  if (lebihBayar) return gagal(PESAN_BERUBAH, 409, null, bayarIds)

  // Id pembayarannya untuk kwitansi (lib/kwitansiDb)
  return { bulan: bagian.length, pembayaranIds: bayarIds }
}

// ── Pembatalan ───────────────────────────────────────────────────────────────

async function batalkan(db: SupabaseClient, sekolahId: string, pembayaranId: string, sekarang: Date): Promise<{ tagihanDihapus: boolean }> {
  const { data, error } = await db.from('pembayaran').select(SELECT_BAYAR)
    .eq('id', pembayaranId).eq('sekolah_id', sekolahId).maybeSingle()
  if (error) throw new GalatDiMuka('Data pembayaran gagal dimuat.', 500, error)
  const p = data as BayarRaw | null
  if (!p) throw new GalatDiMuka('Pembayaran tidak ditemukan. Mungkin sudah dibatalkan.', 404)
  if (dariWali(p)) throw new GalatDiMuka('Pembayaran dari wali (online atau bukti transfer) tidak bisa dibatalkan di sini.', 409)

  const { data: tRow, error: eT } = await db.from('tagihan').select('id, bulan, tahun')
    .eq('id', p.tagihan_id).eq('sekolah_id', sekolahId).maybeSingle()
  if (eT) throw new GalatDiMuka('Data tagihan gagal dimuat.', 500, eT)
  const t = tRow as { id: string; bulan: number; tahun: number } | null
  if (!t || !belumTiba(t, sekarang)) {
    throw new GalatDiMuka('Hanya pembayaran untuk bulan yang belum tiba yang bisa dibatalkan di sini.', 409)
  }

  const { error: eHapus } = await db.from('pembayaran').delete().eq('id', p.id).eq('sekolah_id', sekolahId)
  if (eHapus) throw new GalatDiMuka('Pembayaran gagal dibatalkan.', 500, eHapus)

  // Tagihannya hanya ada karena pembayaran ini. Kalau gagal dihapus, sisanya tetap tidak
  // ditagih sebelum bulannya tiba (belumTiba), jadi pembatalannya sendiri tetap berhasil.
  const { data: sisa, error: eSisa } = await db.from('pembayaran').select('id').eq('tagihan_id', t.id).limit(1)
  if (eSisa || (sisa ?? []).length > 0) return { tagihanDihapus: false }
  return { tagihanDihapus: await urungkan(db, sekolahId, [], [t.id]) }
}

// ── Pintu masuk ──────────────────────────────────────────────────────────────

export type HasilServer<T> = { data: T; error: null } | { data: null; error: string; status: number }

async function jalankan<T>(kerja: () => Promise<T>): Promise<HasilServer<T>> {
  try {
    return { data: await kerja(), error: null }
  } catch (e) {
    if (e instanceof GalatDiMuka) return { data: null, error: e.message, status: e.status }
    console.error('[bayar-di-muka] galat tak terduga:', e)
    return { data: null, error: 'Terjadi kesalahan pada server.', status: 500 }
  }
}

const PESAN_ISIAN = 'Isian tidak valid.'

/** Bulan yang belum tiba beserta harga dan pembayarannya, untuk satu siswa */
export async function bacaDiMuka(db: SupabaseClient, sekolahId: string, siswaId: unknown, sekarang = new Date()): Promise<HasilServer<DataDiMuka>> {
  const id = bacaSiswaIds([siswaId], 1)
  if (!id) return { data: null, error: 'Siswa tidak valid.', status: 400 }
  return jalankan(async () => {
    const { bulan, tanpaPaket } = await muatKonteks(db, sekolahId, id[0], sekarang)
    return { bulan, tanpaPaket }
  })
}

/** Catat satu pembayaran yang mencakup bulan yang belum tiba (body = SimpanDiMuka) */
export async function simpanDiMuka(
  db: SupabaseClient, sekolahId: string, userId: string, body: unknown, sekarang = new Date(),
): Promise<HasilServer<{ bulan: number; pembayaranIds: string[] }>> {
  const isian = bacaIsian(body)
  if (!isian) return { data: null, error: PESAN_ISIAN, status: 400 }
  return jalankan(() => simpan(db, sekolahId, userId, isian, sekarang))
}

/** Batalkan satu pembayaran untuk bulan yang belum tiba */
export async function batalkanDiMuka(
  db: SupabaseClient, sekolahId: string, pembayaranId: unknown, sekarang = new Date(),
): Promise<HasilServer<{ tagihanDihapus: boolean }>> {
  const id = bacaSiswaIds([pembayaranId], 1)
  if (!id) return { data: null, error: PESAN_ISIAN, status: 400 }
  return jalankan(() => batalkan(db, sekolahId, id[0], sekarang))
}
