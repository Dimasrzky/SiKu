import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilPerPotong, ambilSemua } from './ambilSemua'
import { MAKS_CATATAN, tabelBelumAda, type AlasanTindakLanjut } from './catatanTindakLanjut'
import {
  bacaIsianKeluar, bacaTanggal, bulanTerakhirDitagih, formatTanggalPanjang, indeksBulan, LABEL_JENIS_KELUAR,
  type BulanTahun, type HasilKeluar, type PratinjauKeluar, type TagihanSesudahKeluar,
} from './keluarSiswa'
import { tagihanBukti, tanggalWIB } from './rincianKomponen'

// "Keluarkan siswa" dan "Aktifkan kembali" di sisi server (aturannya di lib/keluarSiswa).
// Dipanggil /api/siswa/[id]/keluar dengan klien service role, jadi setiap query di sini
// dibatasi ke sekolah pemanggil. Khusus server — jangan diimpor dari komponen 'use client'.

export type HasilServer<T> = { data: T; error: null } | { data: null; error: string; status: number }

/** Galat yang pesannya aman ditampilkan; rincian dari database hanya masuk log server */
class GalatKeluar extends Error {
  status: number
  constructor(pesan: string, status = 500, sebab?: { code?: string; message?: string } | null) {
    super(pesan)
    this.status = status
    if (sebab) console.error(`[keluar-siswa] ${pesan} — ${sebab.code ?? ''} ${sebab.message ?? ''}`)
  }
}

const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const bacaUuid = (v: unknown): string | null => typeof v === 'string' && POLA_UUID.test(v) ? v.toLowerCase() : null

/** Tabel yang belum tentu ada di semua skema — ketiadaannya bukan kegagalan */
const tabelTidakAda = (e: { code?: string; message?: string }): boolean =>
  e.code === 'PGRST205' || e.code === '42P01' || (e.message ?? '').includes('Could not find the table')

async function jalankan<T>(kerja: () => Promise<T>): Promise<HasilServer<T>> {
  try {
    return { data: await kerja(), error: null }
  } catch (e) {
    if (e instanceof GalatKeluar) return { data: null, error: e.message, status: e.status }
    console.error('[keluar-siswa] galat tak terduga', e)
    return { data: null, error: 'Terjadi kesalahan. Coba lagi.', status: 500 }
  }
}

// ── Rencana: tagihan mana yang dihapus ───────────────────────────────────────

type SiswaRaw = {
  id: string; nama: string; nis: string | null; status: string; jenis_alumni: string | null
  kelas_id: string | null; kelas: { nama: string } | null
}
type TagihanRaw = { id: string; bulan: number; tahun: number; status: string; total_nominal: number }

interface Rencana {
  siswa:   SiswaRaw
  pratinjau: PratinjauKeluar
  /** id tagihan yang akan dihapus */
  hapus:   string[]
}

async function muatSiswaAktif(db: SupabaseClient, sekolahId: string, siswaId: string): Promise<SiswaRaw> {
  const { data, error } = await db.from('siswa')
    .select('id, nama, nis, status, jenis_alumni, kelas_id, kelas:kelas_id(nama)')
    .eq('id', siswaId).eq('sekolah_id', sekolahId).maybeSingle()
  if (error) throw new GalatKeluar('Data siswa gagal dimuat.', 500, error)
  const siswa = data as unknown as SiswaRaw | null
  if (!siswa) throw new GalatKeluar('Siswa tidak ditemukan.', 404)
  if (siswa.status !== 'aktif') throw new GalatKeluar('Siswa ini sudah tidak aktif.', 409)
  return siswa
}

async function susunRencana(db: SupabaseClient, sekolahId: string, siswa: SiswaRaw, batas: BulanTahun): Promise<Rencana> {
  const tagihanRes = await ambilSemua<TagihanRaw>((dari, sampai) => db.from('tagihan')
    .select('id, bulan, tahun, status, total_nominal')
    .eq('sekolah_id', sekolahId).eq('siswa_id', siswa.id)
    .order('id').range(dari, sampai))
  if (tagihanRes.error) throw new GalatKeluar('Data tagihan siswa gagal dimuat.', 500, tagihanRes.error)
  const tagihan = tagihanRes.data
  const ids = tagihan.map(t => t.id)

  // Apa saja yang menunjuk tagihan siswa ini — tagihan yang tersentuh tidak dihapus
  const [bayarRes, trxRes, buktiRes, jobRes] = await Promise.all([
    ambilPerPotong<{ id: string; tagihan_id: string; jumlah: number }>(ids, (p, dari, sampai) => db.from('pembayaran')
      .select('id, tagihan_id, jumlah').in('tagihan_id', p).order('id').range(dari, sampai)),
    ambilPerPotong<{ id: string; tagihan_id: string }>(ids, (p, dari, sampai) => db.from('payment_gateway_trx')
      .select('id, tagihan_id').in('tagihan_id', p).order('id').range(dari, sampai)),
    ambilSemua<{ id: string; tagihan_id: string; pilihan: unknown }>((dari, sampai) => db.from('verifikasi_pembayaran')
      .select('id, tagihan_id, pilihan')
      .eq('sekolah_id', sekolahId).eq('siswa_id', siswa.id)
      .order('id').range(dari, sampai)),
    ambilPerPotong<{ id: string; tagihan_id: string }>(ids, (p, dari, sampai) => db.from('reminder_job')
      .select('id, tagihan_id').in('tagihan_id', p).order('id').range(dari, sampai)),
  ])
  const galat = bayarRes.error ?? buktiRes.error
    ?? (trxRes.error && !tabelTidakAda(trxRes.error) ? trxRes.error : null)
    ?? (jobRes.error && !tabelTidakAda(jobRes.error) ? jobRes.error : null)
  if (galat) throw new GalatKeluar('Data pembayaran siswa gagal dimuat.', 500, galat)

  const terbayar = new Map<string, number>()
  for (const p of bayarRes.data) terbayar.set(p.tagihan_id, (terbayar.get(p.tagihan_id) ?? 0) + Number(p.jumlah))

  const alasan = new Map<string, string>()
  const tandai = (id: string, teks: string) => { if (!alasan.has(id)) alasan.set(id, teks) }
  for (const p of bayarRes.data) tandai(p.tagihan_id, 'Sudah ada pembayaran')
  for (const t of trxRes.error ? [] : trxRes.data) tandai(t.tagihan_id, 'Ada transaksi pembayaran online')
  for (const v of buktiRes.data) for (const id of tagihanBukti(v)) tandai(id, 'Ada bukti transfer dari wali')
  for (const j of jobRes.error ? [] : jobRes.data) tandai(j.tagihan_id, 'Sudah dipakai pengingat WhatsApp')

  const batasIdx = indeksBulan(batas)
  const sesudah: TagihanSesudahKeluar[] = []
  let sisaSampaiKeluar = 0
  let bulanBelumLunas  = 0
  for (const t of tagihan) {
    const bayar = terbayar.get(t.id) ?? 0
    if (indeksBulan(t) > batasIdx) {
      sesudah.push({
        id: t.id, bulan: t.bulan, tahun: t.tahun, nominal: Number(t.total_nominal), terbayar: bayar,
        alasanTetap: alasan.get(t.id) ?? null,
      })
    } else if (t.status !== 'lunas') {
      const sisa = Math.max(0, Number(t.total_nominal) - bayar)
      if (sisa > 0) { sisaSampaiKeluar += sisa; bulanBelumLunas += 1 }
    }
  }
  sesudah.sort((a, b) => indeksBulan(a) - indeksBulan(b))

  return {
    siswa,
    hapus: sesudah.filter(t => t.alasanTetap === null).map(t => t.id),
    pratinjau: {
      siswa: { id: siswa.id, nama: siswa.nama, nis: siswa.nis, kelas: siswa.kelas?.nama ?? null },
      bulanTerakhir: batas,
      sesudah,
      sisaSampaiKeluar,
      bulanBelumLunas,
    },
  }
}

// ── Pratinjau (GET) ──────────────────────────────────────────────────────────

/** Apa yang akan terjadi kalau siswa dikeluarkan per `tanggal` — tidak mengubah apa pun */
export function bacaPratinjauKeluar(
  db: SupabaseClient, sekolahId: string, siswaId: unknown, tanggalRaw: unknown, tagihBulanKeluarRaw: unknown,
): Promise<HasilServer<PratinjauKeluar>> {
  return jalankan(async () => {
    const id = bacaUuid(siswaId)
    if (!id) throw new GalatKeluar('Siswa tidak valid.', 400)
    const tanggal = bacaTanggal(tanggalRaw)
    if (!tanggal) throw new GalatKeluar('Tanggal keluar tidak valid.', 400)
    if (tanggal > tanggalWIB(new Date())) throw new GalatKeluar('Tanggal keluar tidak boleh melewati hari ini.', 400)
    const siswa = await muatSiswaAktif(db, sekolahId, id)
    const batas = bulanTerakhirDitagih(tanggal, tagihBulanKeluarRaw !== '0')
    return (await susunRencana(db, sekolahId, siswa, batas)).pratinjau
  })
}

// ── Keluarkan (POST) ─────────────────────────────────────────────────────────

/**
 * Hapus tagihan sesudah bulan terakhir yang belum tersentuh, lalu jadikan siswa alumni
 * pindah/keluar. Tagihan dihapus lebih dulu: kalau langkah kedua gagal, siswa masih aktif
 * dan bendahara cukup mengulang dari Daftar Siswa (rencananya disusun ulang, tagihan yang
 * sudah terhapus tidak terhitung lagi).
 */
export function keluarkanSiswa(
  db: SupabaseClient, sekolahId: string, userId: string, siswaId: unknown, body: unknown,
): Promise<HasilServer<HasilKeluar>> {
  return jalankan(async () => {
    const id = bacaUuid(siswaId)
    if (!id) throw new GalatKeluar('Siswa tidak valid.', 400)
    const isian = bacaIsianKeluar(body, tanggalWIB(new Date()))
    if (typeof isian === 'string') throw new GalatKeluar(isian, 400)

    const siswa   = await muatSiswaAktif(db, sekolahId, id)
    const batas   = bulanTerakhirDitagih(isian.tanggal, isian.tagihBulanKeluar)
    const rencana = await susunRencana(db, sekolahId, siswa, batas)

    if (rencana.hapus.length > 0) {
      const { error: eItem } = await db.from('tagihan_item').delete().in('tagihan_id', rencana.hapus)
      if (eItem) throw new GalatKeluar('Tagihan sesudah bulan keluar gagal dihapus. Siswa belum dikeluarkan.', 500, eItem)
      const { error: eTagihan } = await db.from('tagihan').delete()
        .in('id', rencana.hapus).eq('sekolah_id', sekolahId).eq('siswa_id', siswa.id)
      if (eTagihan) throw new GalatKeluar('Tagihan sesudah bulan keluar gagal dihapus. Siswa belum dikeluarkan.', 500, eTagihan)
    }

    // Sama dengan yang diisi jalankan_naik_kelas untuk alumni, ditambah tanggal keluarnya.
    // .eq('status', 'aktif'): dua permintaan berbarengan tidak saling menimpa.
    const { data: diubah, error: eSiswa } = await db.from('siswa')
      .update({
        status:        'alumni',
        jenis_alumni:  isian.jenis,
        kelas:         siswa.kelas?.nama ?? null,
        tahun_lulus:   isian.tanggal.slice(0, 4),
        tanggal_lulus: isian.tanggal,
        kelas_id:      null,
      })
      .eq('id', siswa.id).eq('sekolah_id', sekolahId).eq('status', 'aktif')
      .select('id')
    if (eSiswa) {
      const pesan = rencana.hapus.length > 0
        ? `${rencana.hapus.length} tagihan sesudah bulan keluar sudah dihapus, tetapi status siswa gagal diubah. Coba keluarkan lagi.`
        : 'Status siswa gagal diubah. Coba lagi.'
      throw new GalatKeluar(pesan, 500, eSiswa)
    }
    if ((diubah ?? []).length === 0) throw new GalatKeluar('Siswa ini sudah tidak aktif.', 409)

    // Jejak di profil siswa (Laporan → siswa). Tidak menggagalkan: siswanya sudah dikeluarkan.
    const keterangan = `${LABEL_JENIS_KELUAR[isian.jenis]} per ${formatTanggalPanjang(isian.tanggal)}`
    const alasanCatatan: AlasanTindakLanjut = isian.jenis === 'pindah' ? 'pindah_sekolah' : 'lainnya'
    const { error: eCatatan } = await db.from('catatan_tindak_lanjut').insert({
      sekolah_id:  sekolahId,
      siswa_id:    siswa.id,
      alasan:      alasanCatatan,
      catatan:     (isian.catatan ? `${keterangan}. ${isian.catatan}` : keterangan).slice(0, MAKS_CATATAN),
      dibuat_oleh: userId,
    })
    if (eCatatan && !tabelBelumAda(eCatatan)) console.error('[keluar-siswa] catatan tindak lanjut gagal disimpan', eCatatan)

    return { dihapus: rencana.hapus.length, tetap: rencana.pratinjau.sesudah.length - rencana.hapus.length }
  })
}

// ── Aktifkan kembali (DELETE) ────────────────────────────────────────────────

/**
 * Kembalikan siswa pindah/keluar menjadi aktif di kelas pilihan. Alumni lulus tidak bisa:
 * mereka hasil naik kelas. Tagihan yang dulu dihapus tidak kembali — bulan berjalan
 * diterbitkan ulang oleh hitung ulang (dipicu browser), bulan lain lewat Input Tunggakan.
 */
export function aktifkanKembali(
  db: SupabaseClient, sekolahId: string, siswaId: unknown, body: unknown,
): Promise<HasilServer<{ id: string }>> {
  return jalankan(async () => {
    const id = bacaUuid(siswaId)
    if (!id) throw new GalatKeluar('Siswa tidak valid.', 400)
    const kelasId = bacaUuid(body && typeof body === 'object' ? (body as Record<string, unknown>).kelas_id : null)
    if (!kelasId) throw new GalatKeluar('Pilih kelas siswa.', 400)

    const [siswaRes, kelasRes] = await Promise.all([
      db.from('siswa').select('id, status, jenis_alumni').eq('id', id).eq('sekolah_id', sekolahId).maybeSingle(),
      db.from('kelas').select('id').eq('id', kelasId).eq('sekolah_id', sekolahId).maybeSingle(),
    ])
    const galat = siswaRes.error ?? kelasRes.error
    if (galat) throw new GalatKeluar('Data siswa gagal dimuat.', 500, galat)
    const siswa = siswaRes.data as { id: string; status: string; jenis_alumni: string | null } | null
    if (!siswa) throw new GalatKeluar('Siswa tidak ditemukan.', 404)
    if (siswa.status === 'aktif') throw new GalatKeluar('Siswa ini sudah aktif.', 409)
    if (siswa.jenis_alumni !== 'pindah' && siswa.jenis_alumni !== 'keluar') {
      throw new GalatKeluar('Hanya siswa pindah atau keluar yang bisa diaktifkan kembali.', 400)
    }
    if (!kelasRes.data) throw new GalatKeluar('Kelas tidak ditemukan.', 404)

    const { data: diubah, error } = await db.from('siswa')
      .update({ status: 'aktif', jenis_alumni: null, kelas: null, tahun_lulus: null, tanggal_lulus: null, kelas_id: kelasId })
      .eq('id', siswa.id).eq('sekolah_id', sekolahId).eq('status', 'alumni')
      .select('id')
    if (error) throw new GalatKeluar('Siswa gagal diaktifkan kembali.', 500, error)
    if ((diubah ?? []).length === 0) throw new GalatKeluar('Siswa ini sudah aktif.', 409)
    return { id: siswa.id }
  })
}
