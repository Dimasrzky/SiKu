import type { SupabaseClient } from '@supabase/supabase-js'
import { adalahSekolahDemo } from './akunSekolah'
import { ambilSemua } from './ambilSemua'
import { runGenerate } from './generateTagihan'
import { periodeIndex } from './komponenTagihan'
import { bulanTahunWIB } from './pengingat/waktu'

// Penerbitan otomatis tagihan bulan berjalan (keputusan user 2 Des 2026): tagihan terbit
// mulai tanggal 1 pukul 00.05 WIB di semua sekolah mitra aktif, tanpa menunggu admin
// membuka Tagihan Aktif dan tanpa bergantung pada pengingat WhatsApp. Dijalankan setiap
// hari, jadi yang gagal atau baru berpaket ikut terbit pada hari berikutnya; tagihan yang
// sudah ada tidak dibuat lagi. Tidak mengirim pesan apa pun.
//
// Jatuh tempo tidak memengaruhi kapan tagihan terbit, hanya kapan sisanya menjadi tunggakan.
//
// Khusus server (service role). Jangan diimpor dari komponen 'use client'.

const periodeWIB = (d: Date): number => {
  const { bulan, tahun } = bulanTahunWIB(d)
  return periodeIndex(bulan, tahun)
}

/**
 * Terbitkan tagihan bulan berjalan (kalender WIB) untuk satu sekolah. Mengembalikan
 * alasannya kalau tidak terbit, null kalau beres. Tidak pernah melempar: gagal terbit di
 * satu sekolah tidak boleh menghentikan sekolah lain atau pengingatnya.
 *
 * Bulan di luar tahun ajaran aktif dilewati. Tanpa batas ini, tagihan Juli terbit memakai
 * kelas dan harga tahun lalu selama tahun ajaran barunya belum dibuat.
 */
export async function terbitkanBulanIni(
  db: SupabaseClient, sekolahId: string, sekarang: Date, terbitkan: typeof runGenerate = runGenerate,
): Promise<string | null> {
  try {
    // Halaman Tagihan Aktif membaca baris ini tanpa sekolah_id karena RLS yang
    // menyaringnya; di sini service role, jadi sekolahnya wajib disebut
    const { data, error } = await db
      .from('tahun_ajaran').select('nama, tanggal_mulai, tanggal_selesai')
      .eq('sekolah_id', sekolahId).eq('is_aktif', true).maybeSingle()
    if (error) return 'Tahun ajaran aktif gagal dimuat.'
    const ta = data as { nama: string | null; tanggal_mulai: string; tanggal_selesai: string } | null
    if (!ta?.nama) return 'Belum ada tahun ajaran aktif.'

    const kini = periodeWIB(sekarang)
    if (kini < periodeWIB(new Date(ta.tanggal_mulai)) || kini > periodeWIB(new Date(ta.tanggal_selesai))) {
      return 'Bulan ini di luar tahun ajaran aktif.'
    }

    const { bulan, tahun } = bulanTahunWIB(sekarang)
    const hasil = await terbitkan(db, sekolahId, ta.nama, bulan, tahun)
    return hasil.success ? null : (hasil.error ?? 'Tagihan gagal diterbitkan.')
  } catch (e) {
    console.error(`[terbitkan] penerbitan tagihan sekolah ${sekolahId} melempar galat: ${e instanceof Error ? e.message : 'galat tidak dikenal'}`)
    return 'Tagihan gagal diterbitkan.'
  }
}

export interface LaporanTerbit {
  /** Sekolah mitra aktif yang diperiksa, tanpa sekolah demo */
  diperiksa:   number
  tidakTerbit: { sekolahId: string; alasan: string }[]
}

export interface OpsiTerbit {
  sekarang?:  Date
  /** DEMO_SEKOLAH_ID */
  idDemo?:    string
  /** Hanya diganti saat pengujian */
  terbitkan?: typeof runGenerate
}

/** Dipanggil /api/tagihan/terbitkan setiap hari pukul 00.05 WIB. Aman dijalankan berulang. */
export async function terbitkanSemuaSekolah(
  db: SupabaseClient, { sekarang = new Date(), idDemo, terbitkan = runGenerate }: OpsiTerbit = {},
): Promise<{ data: LaporanTerbit; error: null } | { data: null; error: string }> {
  type Baris = { id: string; jenis: string | null; profiles: { role: string | null }[] | null }
  const res = await ambilSemua<Baris>((dari, sampai) => db
    .from('sekolah').select('id, jenis, profiles(role)')
    .eq('status_kemitraan', 'aktif')
    .order('id').range(dari, sampai))
  if (res.error) return { data: null, error: 'Daftar sekolah gagal dimuat.' }

  // Sekolah demo diisi ulang setiap sesi demo
  const sekolah = res.data.filter(s => !adalahSekolahDemo(s, (s.profiles ?? []).map(p => p.role), idDemo))

  const tidakTerbit: LaporanTerbit['tidakTerbit'] = []
  for (const s of sekolah) {
    const alasan = await terbitkanBulanIni(db, s.id, sekarang, terbitkan)
    if (!alasan) continue
    console.warn(`[terbitkan] tagihan bulan berjalan sekolah ${s.id} tidak diterbitkan: ${alasan}`)
    tidakTerbit.push({ sekolahId: s.id, alasan })
  }
  return { data: { diperiksa: sekolah.length, tidakTerbit }, error: null }
}
