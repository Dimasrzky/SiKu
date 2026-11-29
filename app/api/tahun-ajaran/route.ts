import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { periodeIndex } from '@/lib/komponenTagihan'
import { tanggalWIB } from '@/lib/metrikLaporan'
import {
  bolehMenggantikan, pesanEditAktif, pesanTahunAjaranMendatang, tanggalSaja, type IsianTahunAjaran, type KunciEditAktif,
} from '@/lib/tahunAjaran'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

/** Tahun ajaran yang sedang aktif — pembanding tahun ajaran mendatang (lib/tahunAjaran) */
const muatAktif = (sekolahId: string) => supabaseAdmin
  .from('tahun_ajaran')
  .select('id, nama, tanggal_mulai, tanggal_selesai')
  .eq('sekolah_id', sekolahId)
  .eq('is_aktif', true)
  .order('tanggal_mulai', { ascending: false })
  .limit(1)
  .maybeSingle()

type TahunAjaranAktif = { nama: string; tanggal_mulai: string; tanggal_selesai: string }

/**
 * Batas edit tahun ajaran aktif; null kalau ada yang gagal dibaca — tanpa data lengkap
 * tidak boleh dianggap bebas diubah. Tagihan dicari lewat bulannya, bukan
 * tahun_ajaran_id, karena kolom itu kosong di tagihan yang pernah terputus.
 */
async function muatKunci(sekolahId: string, aktif: TahunAjaranAktif): Promise<KunciEditAktif | null> {
  const [tahunAwal, bulanAwal]   = tanggalSaja(aktif.tanggal_mulai).split('-').map(Number)
  const [tahunAkhir, bulanAkhir] = tanggalSaja(aktif.tanggal_selesai).split('-').map(Number)

  const [paketRes, komponenRes, tagihanRes, mendatangRes] = await Promise.all([
    supabaseAdmin.from('paket').select('id')
      .eq('sekolah_id', sekolahId).eq('tahun_ajaran', aktif.nama).limit(1),
    supabaseAdmin.from('komponen_tagihan').select('id')
      .eq('sekolah_id', sekolahId).eq('tahun_ajaran', aktif.nama).limit(1),
    // Tagihan paling akhir sampai bulan terakhir tahun ajaran; kalau itu pun sebelum bulan
    // awalnya, berarti belum ada tagihan di tahun ajaran ini
    supabaseAdmin.from('tagihan').select('bulan, tahun')
      .eq('sekolah_id', sekolahId)
      .or(`tahun.lt.${tahunAkhir},and(tahun.eq.${tahunAkhir},bulan.lte.${bulanAkhir})`)
      .order('tahun', { ascending: false }).order('bulan', { ascending: false })
      .limit(1),
    supabaseAdmin.from('tahun_ajaran').select('nama, tanggal_mulai, diarsipkan_pada')
      .eq('sekolah_id', sekolahId).eq('is_aktif', false)
      .order('tanggal_mulai', { ascending: true }).limit(200),
  ])
  if (paketRes.error || komponenRes.error || tagihanRes.error || mendatangRes.error) {
    console.error('[tahun-ajaran] batas edit gagal dimuat:',
      paketRes.error ?? komponenRes.error ?? tagihanRes.error ?? mendatangRes.error)
    return null
  }

  const palingAkhir = (tagihanRes.data?.[0] ?? null) as { bulan: number; tahun: number } | null
  const terakhir    = palingAkhir
    && periodeIndex(palingAkhir.bulan, palingAkhir.tahun) >= periodeIndex(bulanAwal, tahunAwal) ? palingAkhir : null
  const mendatang = (mendatangRes.data ?? []).find(ta => !ta.diarsipkan_pada && bolehMenggantikan(ta, aktif)) ?? null
  return {
    namaTerkunci:    (paketRes.data ?? []).length > 0 || (komponenRes.data ?? []).length > 0 || terakhir !== null,
    tagihanTerakhir: terakhir ? { bulan: terakhir.bulan, tahun: terakhir.tahun } : null,
    mendatang:       mendatang ? { nama: mendatang.nama as string, tanggal_mulai: mendatang.tanggal_mulai as string } : null,
  }
}

// GET — batas edit tahun ajaran aktif (KunciEditAktif), untuk mengunci isian di form
export async function GET(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return NextResponse.json({ data: null, error: 'Unauthorized' }, { status: 401 })

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ data: null, error: 'Token tidak valid' }, { status: 401 })

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('sekolah_id')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile?.sekolah_id) return NextResponse.json({ data: null, error: 'Profil tidak lengkap' }, { status: 400 })

  const { data: aktif, error: aktifError } = await muatAktif(profile.sekolah_id)
  if (aktifError) return NextResponse.json({ data: null, error: 'Tahun ajaran aktif gagal dimuat. Coba lagi.' }, { status: 500 })
  if (!aktif) return NextResponse.json({ data: null, error: 'Belum ada tahun ajaran aktif.' }, { status: 404 })

  const kunci = await muatKunci(profile.sekolah_id, aktif)
  if (!kunci) return NextResponse.json({ data: null, error: 'Data tahun ajaran gagal dimuat. Coba lagi.' }, { status: 500 })
  return NextResponse.json({ data: kunci, error: null })
}

// POST — tambah tahun ajaran mendatang (is_aktif: false)
export async function POST(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ error: 'Token tidak valid' }, { status: 401 })

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('sekolah_id')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile?.sekolah_id) return NextResponse.json({ error: 'Profil tidak lengkap' }, { status: 400 })

  const body = await req.json() as {
    nama: string
    tanggal_mulai: string
    tanggal_selesai: string
    semester_ganjil_mulai: string
    semester_ganjil_selesai: string
    semester_genap_mulai: string
    semester_genap_selesai: string
  }

  const { data: aktif, error: aktifError } = await muatAktif(profile.sekolah_id)
  if (aktifError) return NextResponse.json({ error: 'Tahun ajaran aktif gagal dimuat. Coba lagi.' }, { status: 500 })
  const ditolak = pesanTahunAjaranMendatang(body, aktif, tanggalWIB(new Date()))
  if (ditolak) return NextResponse.json({ error: ditolak }, { status: 400 })

  const { error } = await supabaseAdmin.from('tahun_ajaran').insert({
    sekolah_id:              profile.sekolah_id,
    nama:                    body.nama,
    tanggal_mulai:           body.tanggal_mulai,
    tanggal_selesai:         body.tanggal_selesai,
    semester_ganjil_mulai:   body.semester_ganjil_mulai,
    semester_ganjil_selesai: body.semester_ganjil_selesai,
    semester_genap_mulai:    body.semester_genap_mulai,
    semester_genap_selesai:  body.semester_genap_selesai,
    is_aktif: false,
  })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: { ok: true }, error: null })
}

// PATCH — aktifkan tahun ajaran berdasarkan id; yang sebelumnya aktif diarsipkan
export async function PATCH(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ error: 'Token tidak valid' }, { status: 401 })

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('sekolah_id')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile?.sekolah_id) return NextResponse.json({ error: 'Profil tidak lengkap' }, { status: 400 })

  const body = await req.json() as { id: string }

  // Penggantinya dipastikan dulu, sebelum ada yang diarsipkan: milik sekolah ini, memang
  // tahun ajaran mendatang, dan mulainya sesudah yang aktif. Tanpa ini, tahun ajaran lama
  // bisa menggantikan yang sedang berjalan, dan id yang salah mengarsipkan yang aktif
  // tanpa pengganti.
  const [{ data: calon, error: calonError }, { data: aktif, error: aktifError }] = await Promise.all([
    supabaseAdmin.from('tahun_ajaran')
      .select('id, tanggal_mulai, is_aktif, diarsipkan_pada')
      .eq('id', body.id)
      .eq('sekolah_id', profile.sekolah_id)
      .maybeSingle(),
    muatAktif(profile.sekolah_id),
  ])
  if (calonError || aktifError) return NextResponse.json({ error: 'Tahun ajaran gagal dimuat. Coba lagi.' }, { status: 500 })
  if (!calon) return NextResponse.json({ error: 'Tahun ajaran tidak ditemukan.' }, { status: 404 })
  // Dibuka di dua tab: tab yang lain sudah mengaktifkannya
  if (calon.is_aktif) return NextResponse.json({ data: { ok: true }, error: null })
  if (calon.diarsipkan_pada || !bolehMenggantikan(calon, aktif)) {
    return NextResponse.json({ error: 'Tahun ajaran ini tidak bisa menggantikan tahun ajaran yang sedang aktif.' }, { status: 409 })
  }

  // Hanya yang sedang aktif yang diarsipkan. Menyapu semua baris akan ikut menandai
  // tahun ajaran mendatang lain sebagai arsip.
  const { error: arsipError } = await supabaseAdmin.from('tahun_ajaran')
    .update({ is_aktif: false, diarsipkan_pada: new Date().toISOString() })
    .eq('sekolah_id', profile.sekolah_id)
    .eq('is_aktif', true)
    .neq('id', body.id)

  if (arsipError) return NextResponse.json({ error: arsipError.message }, { status: 500 })

  const { error } = await supabaseAdmin.from('tahun_ajaran')
    .update({ is_aktif: true, diarsipkan_pada: null })
    .eq('id', body.id)
    .eq('sekolah_id', profile.sekolah_id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: { ok: true }, error: null })
}

// PUT — ubah tahun ajaran aktif atau mendatang di baris yang sama: id, is_aktif, dan
// kenaikan_kelas_pada tidak pernah ikut berubah (lihat lib/tahunAjaran)
export async function PUT(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ error: 'Token tidak valid' }, { status: 401 })

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('sekolah_id')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile?.sekolah_id) return NextResponse.json({ error: 'Profil tidak lengkap' }, { status: 400 })

  const body = await req.json() as IsianTahunAjaran & { id: string }

  const [{ data: lama, error: lamaError }, { data: aktif, error: aktifError }] = await Promise.all([
    supabaseAdmin.from('tahun_ajaran')
      .select('id, is_aktif, diarsipkan_pada')
      .eq('id', body.id)
      .eq('sekolah_id', profile.sekolah_id)
      .maybeSingle(),
    muatAktif(profile.sekolah_id),
  ])
  if (lamaError || aktifError) return NextResponse.json({ error: 'Tahun ajaran gagal dimuat. Coba lagi.' }, { status: 500 })
  if (!lama) return NextResponse.json({ error: 'Tahun ajaran tidak ditemukan.' }, { status: 404 })
  let nama = body.nama
  if (lama.is_aktif) {
    // `aktif` baris yang sama: hanya satu yang boleh aktif per sekolah (index unik)
    if (!aktif || aktif.id !== lama.id) return NextResponse.json({ error: 'Tahun ajaran aktif baru saja berganti. Muat ulang halaman.' }, { status: 409 })
    const kunci = await muatKunci(profile.sekolah_id, aktif)
    if (!kunci) return NextResponse.json({ error: 'Data tahun ajaran gagal dimuat. Coba lagi.' }, { status: 500 })
    const ditolak = pesanEditAktif(body, aktif, kunci)
    if (ditolak) return NextResponse.json({ error: ditolak }, { status: 400 })
    // Nama yang terkunci ditulis persis seperti semula: paket dicocokkan huruf demi huruf
    nama = kunci.namaTerkunci ? aktif.nama : body.nama.trim()
  } else if (lama.diarsipkan_pada) {
    // Form yang dibuka sebelum tahun ajarannya berganti masih mengirim id yang lama
    return NextResponse.json({ error: 'Tahun ajaran ini sudah diarsipkan, jadi tidak bisa diubah. Muat ulang halaman.' }, { status: 409 })
  } else {
    // Tahun ajaran mendatang yang tanggalnya digeser ke masa lalu juga akan langsung
    // diaktifkan, jadi aturannya sama dengan saat ditambahkan
    const ditolak = pesanTahunAjaranMendatang(body, aktif, tanggalWIB(new Date()))
    if (ditolak) return NextResponse.json({ error: ditolak }, { status: 400 })
  }

  const { error } = await supabaseAdmin.from('tahun_ajaran')
    .update({
      updated_at:              new Date().toISOString(),
      nama,
      tanggal_mulai:           body.tanggal_mulai,
      tanggal_selesai:         body.tanggal_selesai,
      semester_ganjil_mulai:   body.semester_ganjil_mulai,
      semester_ganjil_selesai: body.semester_ganjil_selesai,
      semester_genap_mulai:    body.semester_genap_mulai,
      semester_genap_selesai:  body.semester_genap_selesai,
    })
    .eq('id', body.id)
    .eq('sekolah_id', profile.sekolah_id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: { ok: true }, error: null })
}
