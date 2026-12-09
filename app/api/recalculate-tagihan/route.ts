import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilPerPotong, ambilSemua } from '@/lib/ambilSemua'
import { komponenSaatTiba } from '@/lib/bayarDiMuka'
import { runGenerate } from '@/lib/generateTagihan'
import {
  bolehDihitungUlang, hitungUlangTagihan, selaraskanRincianLama, susulanTagihanLunas, type PotonganBeasiswa,
} from '@/lib/hitungUlangTagihan'
import {
  komponenDitagihkan, bangunRiwayatTagih, periodeIndex, periodeDariISO, kunciRiwayat,
  TA_PERIODE_SELECT, type PeriodeTahunAjaran,
} from '@/lib/komponenTagihan'
import { bulanTahunWIB } from '@/lib/pengingat/waktu'
import { berlakuDiBulan, KOLOM_MASA, type MasaPotongan } from '@/lib/masaPotongan'
import { komponenTerbayarPenuh, tagihanBukti } from '@/lib/rincianKomponen'
import { createServiceClient } from '@/lib/supabase-service'

// Menerbitkan tagihan, membaca seluruh tagihan sekolah, lalu menulis koreksinya — bisa
// melewati batas waktu bawaan fungsi Vercel
export const maxDuration = 60

type PaketTotalRaw = {
  tahun_ajaran:  string
  paket_kelas:   { kelas_id: string }[]
  paket_komponen: { komponen_id: string; nominal: number; komponen: { nama: string; jenis: string } | null }[]
}
// `nama` ikut dibawa karena tagihan_item.nama_komponen adalah snapshot teks —
// komponen yang dihapus belakangan tetap terbaca di kuitansi lama
type KompPaket = { komponen_id: string; nominal: number; nama: string; jenis: string }
type TagihanItemInsert = { tagihan_id: string; komponen_id: string; nama_komponen: string; nominal: number; potongan?: number }
// dibeli_pada wajib dimuat di setiap pembacaan: baris pembelian di luar aturan satu baris per komponen
type TagihanItemRaw = { id: string; komponen_id: string | null; nama_komponen: string; nominal: number; potongan: number; dibeli_pada: string | null }
const ITEM_SELECT = 'id, komponen_id, nama_komponen, nominal, potongan, dibeli_pada'
type TagihanItemTersimpan = TagihanItemRaw & { tagihan_id: string }
type PembayaranRaw = { id: string; tagihan_id: string; jumlah: number; alokasi: unknown }
type TagihanRaw = {
  id:            string
  total_nominal: number
  status:        string
  bulan:         number
  tahun:         number
  created_at:    string | null
  tagihan_item:  TagihanItemRaw[]
  siswa: { id: string; kelas: { id: string } | null } | null
}
type BeasiswaRaw = {
  siswa_id:       string
  berlaku_mulai:  string | null
  berlaku_sampai: string | null
  beasiswa: {
    jenis_potongan: 'persen' | 'nominal'
    persen:         number | null
    nominal:        number | null
    beasiswa_komponen: { komponen_id: string }[]
  } | null
}
type IndividuRaw = {
  siswa_id:    string
  komponen_id: string
  nominal:     number
  komponen:    { nama: string; jenis: string } | null
}
type IndividuSiswa = { komponen_id: string; nama: string; jenis: string; nominal: number }

// Berapa total_nominal yang ditulis berbarengan — satu permintaan per tagihan
const UKURAN_TULIS = 20
// Sama dengan potongan .in() di lib/ambilSemua: daftar id ikut terkirim lewat URL
const UKURAN_HAPUS = 150

/** Galat yang pesannya aman ditampilkan; rincian dari database hanya masuk log server */
class GalatRekalkulasi extends Error {}

const galat = (pesan: string, sebab?: { code?: string; message?: string } | null): GalatRekalkulasi => {
  console.error(`[recalculate-tagihan] ${pesan}${sebab ? ` — ${sebab.code ?? ''} ${sebab.message ?? ''}` : ''}`)
  return new GalatRekalkulasi(pesan)
}

/**
 * Rincian tagihan sesudah komponen susulan disisipkan, dibaca ulang dari database.
 *
 * Dua pemanggilan yang berjalan bersamaan sama-sama melihat komponen itu belum tercatat
 * dan sama-sama menyisipkannya. Dari baris kembar hanya yang ber-id terkecil yang
 * dipertahankan: kedua pemanggil memilih baris yang sama, jadi hasil akhirnya tepat satu
 * baris — siapa pun yang selesai lebih dulu.
 */
async function rincianSesudahSusulan(
  db: SupabaseClient, susulan: TagihanItemInsert[],
): Promise<Map<string, TagihanItemRaw[]>> {
  const res = await ambilPerPotong<TagihanItemTersimpan>(
    [...new Set(susulan.map(i => i.tagihan_id))],
    (ids, dari, sampai) => db
      .from('tagihan_item')
      .select(`tagihan_id, ${ITEM_SELECT}`)
      .in('tagihan_id', ids)
      .order('id').range(dari, sampai),
  )
  if (res.error) throw galat('Gagal memuat rincian tagihan.', res.error)

  const kunci        = (tagihanId: string, komponenId: string | null) => `${tagihanId}|${komponenId}`
  const kunciSusulan = new Set(susulan.map(i => kunci(i.tagihan_id, i.komponen_id)))
  const sudahAda     = new Set<string>()
  const kembar: string[] = []
  const rincian = new Map<string, TagihanItemRaw[]>()
  for (const it of [...res.data].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const k = kunci(it.tagihan_id, it.komponen_id)
    // Baris pembelian bukan kembaran susulan: satu komponen boleh dibeli berkali-kali
    if (kunciSusulan.has(k) && !it.dibeli_pada) {
      if (sudahAda.has(k)) { kembar.push(it.id); continue }
      sudahAda.add(k)
    }
    rincian.set(it.tagihan_id, [...(rincian.get(it.tagihan_id) ?? []), { id: it.id, komponen_id: it.komponen_id, nama_komponen: it.nama_komponen, nominal: it.nominal, potongan: it.potongan, dibeli_pada: it.dibeli_pada }])
  }

  for (let i = 0; i < kembar.length; i += UKURAN_HAPUS) {
    const { error } = await db.from('tagihan_item').delete().in('id', kembar.slice(i, i + UKURAN_HAPUS))
    if (error) throw galat('Gagal merapikan rincian tagihan.', error)
  }
  return rincian
}

// Setiap pembacaan di bawah harus lengkap atau menghentikan seluruh proses. Hasilnya
// ditulis kembali ke total_nominal, jadi data yang terpotong atau gagal dimuat tidak boleh
// dibaca sebagai "kosong": daftar beasiswa yang kosong berarti semua potongan dicabut.
async function recalculateAll(db: SupabaseClient, sid: string): Promise<number> {
  // Bulan berjalan menurut kalender WIB. Server berjalan di UTC; dengan jam server, tujuh
  // jam pertama tiap bulan masih dihitung sebagai bulan lalu.
  const { bulan, tahun } = bulanTahunWIB(new Date())

  // Service role melewati RLS, jadi tahun ajaran wajib disaring per sekolah. Tanpa filter
  // ini, dua sekolah yang sama-sama punya tahun ajaran aktif membuat pembacaannya gagal.
  const { data: taData, error: eTa } = await db
    .from('tahun_ajaran')
    .select(`nama, ${TA_PERIODE_SELECT}`)
    .eq('sekolah_id', sid)
    .eq('is_aktif', true)
    .maybeSingle()
  if (eTa) throw galat('Gagal memuat tahun ajaran aktif.', eTa)

  const ta          = (taData ?? null) as (PeriodeTahunAjaran & { nama: string }) | null
  const tahunAjaran = ta?.nama ?? ''

  // Tagihan bulan berjalan untuk siswa aktif yang belum punya diterbitkan lewat fungsi
  // yang sama dengan halaman Tagihan Aktif dan cron pengingat: potongan beasiswa dan
  // komponen individu dihitung saat terbit, bukan dikoreksi pada panggilan berikutnya.
  // Kelas yang belum berpaket dilewati, sama seperti di sana. Gagal terbit bukan alasan
  // untuk berhenti: tagihan yang sudah ada tetap perlu dihitung ulang.
  if (tahunAjaran) {
    const terbit = await runGenerate(db, sid, tahunAjaran, bulan, tahun)
    if (!terbit.success) {
      console.warn(`[recalculate-tagihan] tagihan bulan berjalan sekolah ${sid} tidak diterbitkan: ${terbit.error ?? 'tanpa keterangan'}`)
    }
  }

  // Dibaca sesudah penerbitan, supaya tagihan yang baru terbit ikut masuk riwayat
  const [tagihanRes, paketRes] = await Promise.all([
    // Bertahap sampai habis: satu permintaan terpotong diam-diam di batas baris PostgREST
    ambilSemua<TagihanRaw>((dari, sampai) => db
      .from('tagihan')
      .select(`id, total_nominal, status, bulan, tahun, created_at, tagihan_item(${ITEM_SELECT}), siswa:siswa_id(id, kelas:kelas_id(id))`)
      .eq('sekolah_id', sid)
      .order('id').range(dari, sampai)),
    db
      .from('paket')
      .select('tahun_ajaran, paket_kelas(kelas_id), paket_komponen(komponen_id, nominal, komponen:komponen_id(nama, jenis))')
      .eq('sekolah_id', sid),
  ])
  if (tagihanRes.error) throw galat('Gagal memuat tagihan.', tagihanRes.error)
  if (paketRes.error) throw galat('Gagal memuat paket.', paketRes.error)

  const rows = tagihanRes.data
  if (rows.length === 0) return 0

  // Riwayat penagihan per siswa per komponen — dasar aturan sekali-per-semester
  // dan sekali-per-tahun-ajaran.
  const riwayat = bangunRiwayatTagih(
    rows.map(r => ({
      siswa_id:     r.siswa?.id ?? '',
      bulan:        r.bulan,
      tahun:        r.tahun,
      tagihan_item: r.tagihan_item ?? [],
    }))
  )

  // kelas_id → komponen paket beserta jenis-nya, supaya bisa difilter per bulan.
  // Hanya paket tahun ajaran aktif: paket periode lama memetakan kelas yang sama
  // dan akan saling menimpa secara tidak menentu.
  const kelasKompList = new Map<string, KompPaket[]>()
  for (const p of ((paketRes.data ?? []) as unknown as PaketTotalRaw[])) {
    if (p.tahun_ajaran !== tahunAjaran) continue
    const komps = p.paket_komponen.map(k => ({
      komponen_id: k.komponen_id, nominal: k.nominal,
      nama: k.komponen?.nama ?? '', jenis: k.komponen?.jenis ?? '',
    }))
    for (const pk of p.paket_kelas) kelasKompList.set(pk.kelas_id, komps)
  }

  // ── Backfill snapshot yang hilang ───────────────────────────────────────────
  // Tagihan yang terbit tanpa tagihan_item sama sekali tidak punya rincian, dan
  // seluruh hilir membacanya sebagai bernilai nol. runGenerate tidak akan
  // memperbaikinya: ia melewati siswa yang barisnya sudah ada.
  // kelasKompList hanya memuat paket tahun ajaran aktif. Tagihan dari tahun
  // ajaran lama karenanya harus dilewati — kelasnya bisa saja cocok, tapi
  // komponen dan nominal yang ditambalkan akan milik periode yang salah.
  const taMulai   = ta ? periodeDariISO(ta.tanggal_mulai)   : null
  const taSelesai = ta ? periodeDariISO(ta.tanggal_selesai) : null

  const perluBackfill = rows
    .filter(r => (r.tagihan_item ?? []).length === 0)
    .filter(r => r.siswa?.kelas?.id && kelasKompList.has(r.siswa.kelas.id))
    .filter(r => {
      if (taMulai === null || taSelesai === null) return false
      const periode = periodeIndex(r.bulan, r.tahun)
      return periode >= taMulai && periode <= taSelesai
    })
    // Kronologis: aturan sekali-per-semester dan sekali-per-tahun-ajaran
    // bergantung pada bulan mana yang lebih dulu menagihkan komponen tsb
    .sort((a, b) => periodeIndex(a.bulan, a.tahun) - periodeIndex(b.bulan, b.tahun))

  const backfillItems: TagihanItemInsert[] = []
  for (const r of perluBackfill) {
    const siswaId = r.siswa?.id ?? ''
    const komps   = (kelasKompList.get(r.siswa!.kelas!.id) ?? [])
      .filter(k => komponenDitagihkan(k.jenis, r.bulan, r.tahun, ta, siswaId, k.komponen_id, riwayat))
    if (komps.length === 0) continue

    for (const k of komps) {
      backfillItems.push({
        tagihan_id: r.id, komponen_id: k.komponen_id, nama_komponen: k.nama, nominal: k.nominal,
      })
    }
    // Riwayat ikut tumbuh supaya komponen sekali-bayar tidak diulang di bulan berikutnya
    const periode = periodeIndex(r.bulan, r.tahun)
    for (const k of komps) {
      const kunci = kunciRiwayat(siswaId, k.komponen_id)
      riwayat.set(kunci, [...(riwayat.get(kunci) ?? []), periode])
    }
  }

  if (backfillItems.length > 0) {
    const { data: tertulis, error } = await db
      .from('tagihan_item').insert(backfillItems).select(`tagihan_id, ${ITEM_SELECT}`)
    if (error) throw galat('Gagal memulihkan rincian tagihan.', error)
    // Snapshot in-memory ikut diisi supaya rekalkulasi di bawah memakai hasil backfill,
    // bukan nol — tanpa ini perbaikannya butuh dua kali panggil. Id-nya dibutuhkan untuk
    // menulis potongan per komponen.
    const perTagihan = new Map<string, TagihanItemRaw[]>()
    for (const it of (tertulis ?? []) as TagihanItemTersimpan[]) {
      perTagihan.set(it.tagihan_id, [...(perTagihan.get(it.tagihan_id) ?? []), { id: it.id, komponen_id: it.komponen_id, nama_komponen: it.nama_komponen, nominal: it.nominal, potongan: it.potongan, dibeli_pada: it.dibeli_pada }])
    }
    for (const r of perluBackfill) {
      const baru = perTagihan.get(r.id)
      if (baru) r.tagihan_item = baru
    }
  }

  // ── Hitung ulang: hanya tagihan bulan berjalan yang belum lunas ─────────────
  // Aturannya di lib/hitungUlangTagihan, sama dengan yang ditampilkan halaman Tagihan
  // Aktif. Tagihan bulan-bulan lalu tidak disentuh, dan tagihan lunas hanya dibuka lagi
  // untuk komponen individu yang belum pernah ditagih (langkah 0).
  const sasaran  = rows.filter(r => bolehDihitungUlang(r, bulan, tahun))
  const lunasIni = rows.filter(r => r.bulan === bulan && r.tahun === tahun && r.status === 'lunas')

  // Tagihan bulan lalu yang rinciannya tidak menjumlah ke totalnya (hitung ulang versi
  // lama, sebelum 2 Okt 2026) — hanya yang belum dibayar sama sekali. Totalnya tidak
  // diubah; lihat selaraskanRincianLama.
  const periodeIni = periodeIndex(bulan, tahun)
  const lama = rows.filter(r =>
    periodeIndex(r.bulan, r.tahun) < periodeIni
    && r.status === 'belum_bayar'
    && (r.tagihan_item ?? []).length > 0
    && (r.tagihan_item ?? []).reduce((s, i) => s + i.nominal - i.potongan, 0) !== r.total_nominal)

  const siswaIds = [...new Set([...sasaran, ...lunasIni, ...lama].map(r => r.siswa?.id).filter(Boolean) as string[])]
  if (siswaIds.length === 0) return 0

  // Tanpa saringan tanggal: tiap tagihan memakai potongan yang berlaku di bulan tagihannya
  // (lib/masaPotongan)
  const [bsRes, individuRes] = await Promise.all([
    ambilPerPotong<BeasiswaRaw>(siswaIds, (ids, dari, sampai) => db
      .from('beasiswa_siswa')
      .select(`siswa_id, ${KOLOM_MASA}, beasiswa:beasiswa_id(jenis_potongan, persen, nominal, beasiswa_komponen(komponen_id))`)
      .in('siswa_id', ids)
      .order('id').range(dari, sampai)),
    ambilPerPotong<IndividuRaw>(siswaIds, (ids, dari, sampai) => db
      .from('siswa_komponen_individu')
      .select('siswa_id, komponen_id, nominal, komponen:komponen_id(nama, jenis)')
      .in('siswa_id', ids)
      .order('id').range(dari, sampai)),
  ])
  if (bsRes.error) throw galat('Gagal memuat data beasiswa.', bsRes.error)
  if (individuRes.error) throw galat('Gagal memuat data komponen individu.', individuRes.error)

  // Tagihan yang sudah punya pembayaran, atau bukti transfer yang menunggu verifikasi,
  // tidak boleh kehilangan baris rincian: pembayaran per komponen menunjuk ke baris itu
  const [bayarRes, buktiRes] = await Promise.all([
    ambilPerPotong<PembayaranRaw>([...sasaran, ...lunasIni, ...lama].map(r => r.id), (ids, dari, sampai) => db
      .from('pembayaran')
      .select('id, tagihan_id, jumlah, alokasi')
      .in('tagihan_id', ids)
      .order('id').range(dari, sampai)),
    ambilSemua<{ tagihan_id: string; pilihan: unknown }>((dari, sampai) => db
      .from('verifikasi_pembayaran')
      .select('id, tagihan_id, pilihan')
      .eq('sekolah_id', sid).eq('status', 'menunggu')
      .order('id').range(dari, sampai)),
  ])
  if (bayarRes.error) throw galat('Gagal memuat pembayaran.', bayarRes.error)
  if (buktiRes.error) throw galat('Gagal memuat bukti yang menunggu verifikasi.', buktiRes.error)
  const adaPembayaran = new Set([
    ...bayarRes.data.map(p => p.tagihan_id),
    ...buktiRes.data.flatMap(tagihanBukti),
  ])
  const pembayaranTagihan = new Map<string, PembayaranRaw[]>()
  for (const p of bayarRes.data) pembayaranTagihan.set(p.tagihan_id, [...(pembayaranTagihan.get(p.tagihan_id) ?? []), p])

  // siswa_id → beasiswa list, beserta masa berlakunya (lib/masaPotongan)
  type BeasiswaBerlaku = PotonganBeasiswa & { masa: MasaPotongan }
  const beasiswaSiswa = new Map<string, BeasiswaBerlaku[]>()
  for (const row of bsRes.data) {
    if (!row.beasiswa) continue
    const list = beasiswaSiswa.get(row.siswa_id) ?? []
    list.push({
      jenis_potongan: row.beasiswa.jenis_potongan,
      persen:         row.beasiswa.persen,
      nominal:        row.beasiswa.nominal,
      komponen_ids:   new Set(row.beasiswa.beasiswa_komponen.map(bk => bk.komponen_id)),
      masa:           { berlaku_mulai: row.berlaku_mulai, berlaku_sampai: row.berlaku_sampai },
    })
    beasiswaSiswa.set(row.siswa_id, list)
  }
  /** Beasiswa siswa yang berlaku di bulan tagihan itu */
  const beasiswaPada = (siswaId: string, r: { bulan: number; tahun: number }): PotonganBeasiswa[] =>
    (beasiswaSiswa.get(siswaId) ?? []).filter(b => berlakuDiBulan(b.masa, r.bulan, r.tahun))

  // siswa_id → individu list
  const siswaIndividuMap = new Map<string, IndividuSiswa[]>()
  for (const row of individuRes.data) {
    if (!row.komponen) continue
    const list = siswaIndividuMap.get(row.siswa_id) ?? []
    list.push({ komponen_id: row.komponen_id, nama: row.komponen.nama, jenis: row.komponen.jenis, nominal: row.nominal })
    siswaIndividuMap.set(row.siswa_id, list)
  }

  // Tagihan yang terbit lewat bayar di muka dilengkapi saat bulannya tiba
  const saatTiba = (r: TagihanRaw): IndividuSiswa[] => komponenSaatTiba<IndividuSiswa>(
    r, kelasKompList.get(r.siswa?.kelas?.id ?? '') ?? [], siswaIndividuMap.get(r.siswa?.id ?? '') ?? [])

  const hitung = (r: TagihanRaw) => {
    const siswaId = r.siswa?.id ?? ''
    const items   = r.tagihan_item ?? []
    const penuh   = komponenTerbayarPenuh(items, pembayaranTagihan.get(r.id) ?? [])
    return hitungUlangTagihan({
      siswaId, bulan: r.bulan, tahun: r.tahun, totalTersimpan: r.total_nominal,
      rincian:  items,
      terbayar: new Set(items.flatMap((it, i) => penuh.has(it.id) ? [i] : [])),
      individu: siswaIndividuMap.get(siswaId) ?? [],
      saatTiba: saatTiba(r),
      paket:    kelasKompList.get(r.siswa?.kelas?.id ?? '') ?? [],
      beasiswa: beasiswaPada(siswaId, r),
      ta, riwayat,
      rapikan:  r.status === 'belum_bayar' && !adaPembayaran.has(r.id),
    })
  }

  const tagihanBerubah = new Set<string>()

  // Langkah 0 — tagihan lunas yang siswanya punya komponen individu sekali bayar / per
  // semester yang belum pernah ditagih dibuka lagi (susulanTagihanLunas): rincian pembayaran
  // lama dikunci, lalu totalnya dinaikkan — statusnya dihitung ulang oleh database. Sesudah
  // itu ia diproses seperti tagihan belum lunas, dan langkah 1 yang mencatat komponennya.
  for (const r of lunasIni) {
    const siswaId = r.siswa?.id ?? ''
    const susulanLunas = susulanTagihanLunas({
      siswaId, bulan: r.bulan, tahun: r.tahun, totalTersimpan: r.total_nominal,
      rincian:    r.tagihan_item ?? [],
      pembayaran: pembayaranTagihan.get(r.id) ?? [],
      individu:   siswaIndividuMap.get(siswaId) ?? [],
      saatTiba:   saatTiba(r),
      beasiswa:   beasiswaPada(siswaId, r),
      ta, riwayat,
    })
    if (!susulanLunas) continue
    const { total, kunci } = susulanLunas
    if (kunci) {
      const { error } = await db.from('pembayaran').update({ alokasi: kunci.alokasi })
        .eq('id', kunci.pembayaran_id).eq('sekolah_id', sid)
      if (error) throw galat('Gagal mencatat rincian pembayaran.', error)
      const p = bayarRes.data.find(x => x.id === kunci.pembayaran_id)
      if (p) p.alokasi = kunci.alokasi
    }
    const { error } = await db.from('tagihan').update({ total_nominal: total }).eq('id', r.id).eq('sekolah_id', sid)
    if (error) throw galat('Gagal membuka tagihan untuk komponen individu.', error)
    r.total_nominal = total
    r.status        = 'cicilan'
    sasaran.push(r)
    tagihanBerubah.add(r.id)
  }

  // Langkah 1 — komponen individu yang ditambahkan setelah tagihan terbit dicatat ke
  // rincian lebih dulu. Rincian yang sudah tertulis tanpa total masih pulih sendiri pada
  // panggilan berikutnya; total tanpa rincian tidak — komponennya ditagih lagi bulan depan.
  const susulan: TagihanItemInsert[] = sasaran.flatMap(r => hitung(r).susulan.map(k => ({
    tagihan_id: r.id, komponen_id: k.komponen_id, nama_komponen: k.nama, nominal: k.nominal,
  })))
  if (susulan.length > 0) {
    const { error } = await db.from('tagihan_item').insert(susulan)
    if (error) throw galat('Gagal mencatat komponen individu ke rincian tagihan.', error)

    const rincian = await rincianSesudahSusulan(db, susulan)
    for (const r of sasaran) {
      const baru = rincian.get(r.id)
      if (baru) r.tagihan_item = baru
    }
  }

  const hasilHitung = new Map(sasaran.map(r => [r.id, hitung(r)]))

  // Langkah 2 — rincian per komponen dari hitungan yang sama, sebelum totalnya: nominal
  // (pengganti dari komponen individu, atau nominal paket hari ini) dan potongan beasiswa.
  // Potongan per komponen adalah dasar harga per komponen di halaman bayar wali: selama
  // belum tertulis, tagihan itu hanya bisa dibayar utuh.
  // Baris yang dibuang (komponen dobel / sudah keluar dari paket) dihapus lebih dulu
  const dibuang: string[] = []
  const rincianBaru: { id: string; ubah: { nominal?: number; potongan?: number } }[] = []
  for (const r of sasaran) {
    const { total, nominal, potongan, buang } = hasilHitung.get(r.id)!
    if (total === null) continue
    const buangIdx = new Set(buang)
    ;(r.tagihan_item ?? []).forEach((it, i) => {
      if (buangIdx.has(i)) { dibuang.push(it.id); tagihanBerubah.add(r.id); return }
      const ubah: { nominal?: number; potongan?: number } = {}
      const n = nominal[i]
      const p = potongan[i]
      if (n !== undefined && Number.isFinite(n) && n !== it.nominal)  ubah.nominal  = n
      if (p !== undefined && Number.isFinite(p) && p !== it.potongan) ubah.potongan = p
      if (Object.keys(ubah).length === 0) return
      rincianBaru.push({ id: it.id, ubah })
      tagihanBerubah.add(r.id)
    })
  }
  for (let i = 0; i < dibuang.length; i += UKURAN_HAPUS) {
    const { error } = await db.from('tagihan_item').delete().in('id', dibuang.slice(i, i + UKURAN_HAPUS))
    if (error) throw galat('Gagal membuang komponen dobel dari rincian tagihan.', error)
  }
  // Beberapa sekaligus, bukan semuanya: ratusan permintaan berbarengan mudah ditolak
  // server, dan penulisan yang gagal harus terlihat — bukan dihitung sebagai berhasil
  for (let i = 0; i < rincianBaru.length; i += UKURAN_TULIS) {
    const hasil = await Promise.all(
      rincianBaru.slice(i, i + UKURAN_TULIS).map(({ id, ubah }) =>
        db.from('tagihan_item').update(ubah).eq('id', id)
      )
    )
    const gagal = hasil.find(h => h.error)
    if (gagal?.error) throw galat('Gagal menyimpan rincian per komponen.', gagal.error)
  }

  // Langkah 3 — total dari rincian yang sudah pasti
  const toUpdate: { id: string; total: number }[] = []
  for (const r of sasaran) {
    const { total } = hasilHitung.get(r.id)!
    if (total !== null && total !== r.total_nominal) toUpdate.push({ id: r.id, total })
  }
  for (let i = 0; i < toUpdate.length; i += UKURAN_TULIS) {
    const hasil = await Promise.all(
      toUpdate.slice(i, i + UKURAN_TULIS).map(({ id, total }) =>
        db.from('tagihan').update({ total_nominal: total }).eq('id', id).eq('sekolah_id', sid)
      )
    )
    const gagal = hasil.find(h => h.error)
    if (gagal?.error) throw galat('Gagal menyimpan total tagihan.', gagal.error)
    toUpdate.slice(i, i + UKURAN_TULIS).forEach(u => tagihanBerubah.add(u.id))
  }

  // Langkah 4 — rincian tagihan bulan lalu diselaraskan dengan totalnya, total tidak
  // diubah. Potongan baris yang ada ditulis lebih dulu, lalu komponen susulan: kalau
  // penulisan berhenti di tengah, panggilan berikutnya menghitung potongan dari awal lagi
  // dengan susulan yang sama, jadi hasilnya tetap.
  const potonganLama: { id: string; potongan: number }[] = []
  const susulanLama: TagihanItemInsert[] = []
  const tagihanLama = new Set<string>()
  for (const r of lama) {
    if (adaPembayaran.has(r.id)) continue
    const siswaId = r.siswa?.id ?? ''
    const items   = r.tagihan_item ?? []
    const hasil   = selaraskanRincianLama({
      siswaId, bulan: r.bulan, tahun: r.tahun, totalTersimpan: r.total_nominal,
      rincian:  items,
      individu: siswaIndividuMap.get(siswaId) ?? [],
      paket:    kelasKompList.get(r.siswa?.kelas?.id ?? '') ?? [],
      beasiswa: beasiswaPada(siswaId, r),
      ta, riwayat,
    })
    if (!hasil) continue
    tagihanLama.add(r.id)
    items.forEach((it, i) => {
      if (hasil.potongan[i] !== it.potongan) potonganLama.push({ id: it.id, potongan: hasil.potongan[i] })
    })
    hasil.susulan.forEach((k, j) => susulanLama.push({
      tagihan_id: r.id, komponen_id: k.komponen_id, nama_komponen: k.nama, nominal: k.nominal,
      potongan: hasil.potongan[items.length + j],
    }))
  }
  for (let i = 0; i < potonganLama.length; i += UKURAN_TULIS) {
    const hasil = await Promise.all(
      potonganLama.slice(i, i + UKURAN_TULIS).map(({ id, potongan }) =>
        db.from('tagihan_item').update({ potongan }).eq('id', id)
      )
    )
    const gagal = hasil.find(h => h.error)
    if (gagal?.error) throw galat('Gagal menyelaraskan rincian tagihan bulan lalu.', gagal.error)
  }
  if (susulanLama.length > 0) {
    const { error } = await db.from('tagihan_item').insert(susulanLama)
    if (error) throw galat('Gagal mencatat komponen individu ke rincian tagihan bulan lalu.', error)
    // Dua panggilan bersamaan sama-sama menyisipkan — baris kembarnya dirapikan
    await rincianSesudahSusulan(db, susulanLama)
  }
  tagihanLama.forEach(id => tagihanBerubah.add(id))

  return tagihanBerubah.size
}

export async function POST(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const db = createServiceClient()
  const { data: { user }, error: authError } = await db.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ error: 'Token tidak valid' }, { status: 401 })

  const { data: profile } = await db
    .from('profiles').select('sekolah_id').eq('id', user.id).maybeSingle()
  if (!profile?.sekolah_id) return NextResponse.json({ error: 'Profil tidak lengkap' }, { status: 400 })

  try {
    const updated = await recalculateAll(db, profile.sekolah_id as string)
    return NextResponse.json({ updated })
  } catch (err) {
    if (err instanceof GalatRekalkulasi) return NextResponse.json({ error: err.message }, { status: 500 })
    console.error('[recalculate-tagihan] galat tak terduga:', err)
    return NextResponse.json({ error: 'Terjadi kesalahan saat menghitung ulang tagihan.' }, { status: 500 })
  }
}
