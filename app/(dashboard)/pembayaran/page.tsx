'use client'

import { Suspense, useState, useEffect, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Search, Banknote, ChevronDown, CreditCard, X, Eye, History, Pencil,
  CheckCircle2, Wallet, Building2, QrCode, TrendingUp, ReceiptText, AlertTriangle,
} from 'lucide-react'
import { bacaNomorKwitansi, tanggalKwitansi } from '@/lib/kwitansi'
import { muatKwitansi, petaKwitansi, type KwitansiTersimpan } from '@/lib/kwitansiDb'
import { ModalKwitansi } from '@/components/pembayaran/ModalKwitansi'
import { supabase } from '@/lib/supabase'
import { ambilPerPotong, ambilSemua } from '@/lib/ambilSemua'
import { dicatatBendahara } from '@/lib/editPembayaran'
import { lewatGateway } from '@/lib/metodeBayar'
import { periodeDariISO, periodeIndex, TA_PERIODE_SELECT } from '@/lib/komponenTagihan'
import { muatRingkasanPeriode, RINGKASAN_PERIODE_KOSONG, type RingkasanPeriode } from '@/lib/ringkasanPeriode'
import { bulanPembanding, labelRentangBulan, memuatHariIni, rentangBayar, ringkasBulanan } from '@/lib/periodePembayaran'
import { bacaAlokasi, bacaPilihanTersimpan, type UnitBayar } from '@/lib/rincianKomponen'
import { gabungPerHari, kunciGabung, labelBulanTagihan, labelUrutan, statusGabung } from '@/lib/gabungPembayaran'
import type { TahunAjaranLaporan } from '@/lib/useDataLaporan'
import { useFilterPembayaran } from '@/lib/useFilterPembayaran'
import { FilterPembayaran } from '@/components/pembayaran/FilterPembayaran'
import { ModalDetailPembayaran } from '@/components/pembayaran/ModalDetailPembayaran'
import { ModalEditPembayaran, type HasilEdit } from '@/components/pembayaran/ModalEditPembayaran'
import { IsiSkeletonPembayaran, SkeletonPembayaran } from '@/components/skeleton/SkeletonPembayaran'

// ── Helpers ───────────────────────────────────────────────────────────────────

const BULAN_NAMES = [
  '', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

const formatRp = (n: number) => 'Rp ' + n.toLocaleString('id-ID')

const waktuMs = (iso: string): number => new Date(iso).getTime()

const formatRpShort = (n: number) => {
  if (n >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1)}M`
  if (n >= 1_000_000)     return `Rp ${(n / 1_000_000).toFixed(1)}jt`
  if (n >= 1_000)         return `Rp ${(n / 1_000).toFixed(0)}rb`
  return formatRp(n)
}

const rpInput = (v: string) =>
  v.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')

function getInitials(nama: string): string {
  const parts = nama.trim().split(' ').filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return nama.slice(0, 2).toUpperCase()
}


// ── Types ─────────────────────────────────────────────────────────────────────

interface TagihanRow {
  id:            string
  total_nominal: number
  status:        'lunas' | 'belum_bayar' | 'cicilan'
  bulan:         number
  tahun:         number
  siswa: {
    id:    string
    nama:  string
    nis:   string | null
    no_wa: string | null
    kelas: { id: string; nama: string; warna: string; jenjang: string } | null
  } | null
}

interface PembayaranRecord {
  id:           string
  tagihan_id:   string
  jumlah:       number
  metode:       string
  tanggal_bayar: string
  catatan:      string | null
  /** Komponen yang ditutup (lib/rincianKomponen); null = tanpa rincian */
  alokasi:      unknown
  status:         string
  sumber:         string | null
  gateway_trx_id: string | null
}

/** Satu pembayaran beserta tagihannya (bulan apa pun) */
interface RiwayatBayar {
  pembayaran: PembayaranRecord
  tagihan:    TagihanRow
  /** Urutan di antara seluruh pembayaran tagihan itu, termasuk yang masuk bulan lain */
  ke:         number
  terakhir:   boolean
  /** Seluruh pembayaran tagihan itu sampai sekarang */
  paidTotal:  number
  count:      number
}

type BayarTagihan = Pick<PembayaranRecord, 'id' | 'tagihan_id' | 'jumlah' | 'tanggal_bayar'>

/**
 * Seluruh riwayat satu siswa, semua bulan — tautan "Lihat semua" di Tagihan Aktif
 * (/pembayaran?siswa_id=…)
 */
interface RiwayatSiswa {
  siswaId: string
  /** null = siswa tidak ada di sekolah ini */
  nama:    string | null
  gagal:   boolean
  riwayat: RiwayatBayar[]
}

const SELECT_TAGIHAN    = 'id, total_nominal, status, bulan, tahun, siswa:siswa_id(id, nama, nis, no_wa, kelas:kelas_id(id, nama, warna, jenjang))'
const SELECT_PEMBAYARAN = 'id, tagihan_id, jumlah, metode, tanggal_bayar, catatan, alokasi, status, sumber, gateway_trx_id'

/** `semuaBayar` = seluruh pembayaran tagihan-tagihan itu, dasar "Pembayaran ke-" dan pelunasnya */
function susunRiwayat(
  masuk:      PembayaranRecord[],
  tagihanPer: Map<string, TagihanRow>,
  semuaBayar: BayarTagihan[],
): RiwayatBayar[] {
  const bayarPer = new Map<string, BayarTagihan[]>()
  for (const p of semuaBayar) bayarPer.set(p.tagihan_id, [...(bayarPer.get(p.tagihan_id) ?? []), p])
  return masuk.flatMap(p => {
    const t = tagihanPer.get(p.tagihan_id)
    if (!t) return []
    const urut = [...(bayarPer.get(p.tagihan_id) ?? [p])]
      .sort((a, b) => a.tanggal_bayar.localeCompare(b.tanggal_bayar) || a.id.localeCompare(b.id))
    const ke = Math.max(1, urut.findIndex(x => x.id === p.id) + 1)
    return [{
      pembayaran: p, tagihan: t, ke,
      terakhir:  ke === urut.length,
      paidTotal: urut.reduce((s, x) => s + x.jumlah, 0),
      count:     urut.length,
    }]
  })
}

/** Yang tidak mengikuti filter periode */
interface DataTetap {
  /** Tahun ajaran aktif lebih dulu, lalu arsip */
  daftarTA:  TahunAjaranLaporan[]
  idAktif:   string | null
  /** Tagihan bulan berjalan — daftar kelas di pilihan filter */
  tagihan:   TagihanRow[]
  verif:     VerifikasiMenungguRow[]
  /** Seluruh tahun ajaran aktif — dasar kartu Tingkat Pelunasan */
  ringkasan: RingkasanPeriode
  gagal:     boolean
}

/** Pembayaran satu periode. `kunci` menandai periode asalnya: hasil periode lain diabaikan */
interface MuatanPeriode {
  kunci:      string
  gagal:      boolean
  riwayat:    RiwayatBayar[]
  /** Uang yang masuk pada bulan pembanding kartu Tren */
  pembanding: number
}

interface VerifikasiMenungguRow {
  id:               string
  tagihan_id:       string
  nominal_diajukan: number
  created_at:       string
  jenis:            string
  pilihan:          unknown
  total_dipilih:    number | null
  rencana_lunas:    string | null
  catatan_wali:     string | null
  siswa: {
    id:    string
    nama:  string
    nis:   string | null
    kelas: { id: string; nama: string; warna: string; jenjang: string } | null
  } | null
  tagihan: { bulan: number; tahun: number } | null
}

type EffectiveStatus = 'lunas' | 'cicilan' | 'belum_bayar' | 'menunggak' | 'menunggu_verifikasi'

interface DisplayRow {
  key:             string
  /** null untuk bukti transfer yang belum diverifikasi */
  pembayaran_id:   string | null
  /** Dicatat bendahara, jadi bisa diubah dan dihapus (lib/editPembayaran) */
  bisa_edit:       boolean
  tagihan_id:      string
  siswa_id:        string
  siswa_nama:      string
  siswa_nis:       string | null
  kelas_id:        string
  kelas_nama:      string
  kelas_warna:     string
  nominal:         number
  tagihan_total:   number
  paid_total:      number
  payment_count:   number
  metode:          string | null
  ke:              number | null
  /** Bulan tagihan yang dibayar, mis. "Agustus 2026" — "Pembayaran ke-" dihitung per tagihan ini */
  bulan_tagihan:   string | null
  effectiveStatus: EffectiveStatus
  tanggal:         string | null
  tagihan_status:  TagihanRow['status']
  /** pembayaran.alokasi — komponen yang dibayar, dibaca tombol mata */
  alokasi:         unknown
  /** Komponen pilihan wali di bukti yang belum diverifikasi; null = tanpa pilihan */
  pilihan:         UnitBayar[] | null
  /** Bukti cicilan dari wali yang belum diverifikasi */
  cicilan:         { totalDipilih: number; rencana: string | null; catatan: string | null } | null
}

/**
 * Satu baris tabel. Pembayaran satu siswa pada hari dan metode yang sama digabung
 * (lib/gabungPembayaran); di database tetap satu pembayaran per tagihan, yaitu `bagian`.
 */
interface BarisTabel {
  key:             string
  siswa_id:        string
  siswa_nama:      string
  siswa_nis:       string | null
  kelas_id:        string
  kelas_nama:      string
  kelas_warna:     string
  nominal:         number
  metode:          string | null
  tanggal:         string | null
  effectiveStatus: EffectiveStatus
  /** "November, Desember 2026" */
  label_bulan:     string | null
  /** "Pembayaran ke-1", "Nov ke-2 · Des ke-1", atau "Belum tercatat" */
  label_urutan:    string
  cicilan:         DisplayRow['cicilan']
  /** Bulan tagihan terlama dulu; bukti yang menunggu verifikasi: dirinya sendiri */
  bagian:          DisplayRow[]
}

const barisDari = (r: DisplayRow): Omit<BarisTabel, 'key' | 'nominal' | 'tanggal' | 'effectiveStatus' | 'label_bulan' | 'label_urutan' | 'bagian'> => ({
  siswa_id: r.siswa_id, siswa_nama: r.siswa_nama, siswa_nis: r.siswa_nis,
  kelas_id: r.kelas_id, kelas_nama: r.kelas_nama, kelas_warna: r.kelas_warna,
  metode: r.metode, cicilan: r.cicilan,
})

// ── Config ────────────────────────────────────────────────────────────────────

const STATUS_CFG: Record<EffectiveStatus, { label: string; bg: string; color: string }> = {
  lunas:               { label: 'Lunas',               bg: '#D1FAE5', color: '#065F46' },
  cicilan:             { label: 'Cicilan',              bg: '#1A2C4E', color: '#FFFFFF' },
  belum_bayar:         { label: 'Belum Bayar',          bg: '#DBEAFE', color: '#1D4ED8' },
  menunggak:           { label: 'Menunggak',            bg: '#FEE2E2', color: '#DC2626' },
  menunggu_verifikasi: { label: 'Menunggu Verifikasi',  bg: '#FEF3C7', color: '#D97706' },
}

const METODE_OPTIONS = [
  { value: 'tunai',    label: 'Tunai',           icon: Wallet   },
  { value: 'transfer', label: 'Transfer',         icon: Building2 },
  { value: 'qris',    label: 'QRIS',             icon: QrCode   },
  { value: 'va',      label: 'Virtual Account',  icon: CreditCard },
]

const METODE_BADGE: Record<string, { label: string; bg: string; color: string }> = {
  tunai:    { label: 'Tunai',    bg: '#DCFCE7', color: '#16A34A' },
  transfer: { label: 'Transfer', bg: '#DBEAFE', color: '#1D4ED8' },
  qris:     { label: 'QRIS',    bg: '#F3E8FF', color: '#7C3AED' },
  va:       { label: 'VA',      bg: '#FEF3C7', color: '#D97706' },
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SelectArrow() {
  return (
    <ChevronDown size={14} style={{
      position: 'absolute', right: 10, top: '50%',
      transform: 'translateY(-50%)', pointerEvents: 'none', color: '#64748B',
    }} />
  )
}

/** Kotak navy dua baris di kartu ketiga; baris bawah lebih redup */
function KotakDuaBaris({ atas, bawah }: { atas: { label: string; nilai: string }; bawah: { label: string; nilai: string } }) {
  return (
    <div style={{ background:'#1A2C4E', borderRadius:10, overflow:'hidden' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:'0.5rem', padding:'0.6rem 0.875rem' }}>
        <span style={{ fontSize:'0.8rem', fontWeight:700, color:'#fff' }}>{atas.label}</span>
        <span style={{ fontSize:'0.8rem', fontWeight:700, color:'#fff', whiteSpace:'nowrap' }}>{atas.nilai}</span>
      </div>
      <div style={{ height:1, background:'rgba(255,255,255,0.12)', margin:'0 0.875rem' }} />
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:'0.5rem', padding:'0.6rem 0.875rem' }}>
        <span style={{ fontSize:'0.78rem', fontWeight:500, color:'rgba(255,255,255,0.55)' }}>{bawah.label}</span>
        <span style={{ fontSize:'0.78rem', fontWeight:600, color:'rgba(255,255,255,0.55)', whiteSpace:'nowrap' }}>{bawah.nilai}</span>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

// useSearchParams wajib berada di bawah batas Suspense, kalau tidak build gagal
// saat Next mencoba melakukan prerender statis halaman ini.
export default function PembayaranPage() {
  return (
    <Suspense fallback={<SkeletonPembayaran />}>
      <PembayaranContent />
    </Suspense>
  )
}

// Nilai tetap supaya hook di bawah tidak menghitung ulang setiap render
const TANPA_TA: TahunAjaranLaporan[] = []
const TANPA_RIWAYAT: RiwayatBayar[]  = []

function PembayaranContent() {
  const router  = useRouter()
  // Terisi = riwayat satu siswa saja, semua bulan; kosong = riwayat periode terpilih semua siswa
  const siswaId = useSearchParams().get('siswa_id') ?? ''

  const [sekarang] = useState(() => new Date())

  const [sekolahId,      setSekolahId]      = useState('')
  // Tidak mengikuti filter periode; null = masih dimuat
  const [dataTetap,      setDataTetap]      = useState<DataTetap | null>(null)
  // Pembayaran pada periode terpilih menurut tanggal bayarnya — riwayat transaksi halaman ini
  const [muatan,         setMuatan]         = useState<MuatanPeriode | null>(null)
  const [riwayatSiswa,   setRiwayatSiswa]   = useState<RiwayatSiswa | null>(null)
  const [muatUlang,      setMuatUlang]      = useState(0)
  const [search,         setSearch]         = useState('')
  const [filterKelas,    setFilterKelas]    = useState('semua')
  const [filterMetode,   setFilterMetode]   = useState('semua')
  const [currentPage,    setCurrentPage]    = useState(1)
  const PAGE_SIZE = 10

  // Baris yang dibuka lewat tombol mata
  const [detail,       setDetail]       = useState<BarisTabel | null>(null)
  // Baris gabungan yang pensilnya ditekan: pilih dulu bulan tagihan yang diubah
  const [pilihEdit,    setPilihEdit]    = useState<BarisTabel | null>(null)
  // Pembayaran yang dibuka lewat tombol pensil, lalu pemberitahuan sesudah disimpan
  const [edit,         setEdit]         = useState<DisplayRow | null>(null)
  const [kabar,        setKabar]        = useState('')

  // Kwitansi Catat Pembayaran Manual (lib/kwitansiDb): id pembayaran → kwitansinya, kwitansi
  // yang sedang dibuka untuk dicetak ulang, dan hasil cari nomor kwitansi
  const [kwitansiPer,   setKwitansiPer]   = useState<Map<string, { id: string; nomor: string }>>(new Map())
  const [kwitansiBuka,  setKwitansiBuka]  = useState<KwitansiTersimpan | null>(null)
  const [kwitansiMuat,  setKwitansiMuat]  = useState<string | null>(null)
  const [kwitansiGalat, setKwitansiGalat] = useState('')
  const [cariKwitansi,  setCariKwitansi]  = useState<{ nomor: string; status: 'gagal' | 'siap'; hasil: KwitansiTersimpan | null; galat: string } | null>(null)
  const [namaSekolah,   setNamaSekolah]   = useState('')

  // Modal state
  const [modal,        setModal]        = useState<DisplayRow | null>(null)
  const [jumlahBayar,  setJumlahBayar]  = useState('')
  const [metodeBayar,  setMetodeBayar]  = useState('tunai')
  // Tanggal lokal, bukan UTC — toISOString() memberi tanggal kemarin sebelum pukul 07.00 WIB
  const [tanggalBayar, setTanggalBayar] = useState(sekarang.toLocaleDateString('en-CA'))
  const [keterangan,   setKeterangan]   = useState('')
  const [saving,       setSaving]       = useState(false)
  const [saveError,    setSaveError]    = useState('')
  const [savedOk,      setSavedOk]     = useState(false)

  // ── Load profile ──────────────────────────────────────────────────────────

  useEffect(() => {
    const init = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: p } = await supabase
        .from('profiles').select('sekolah_id').eq('id', user.id).maybeSingle()
      if (!p?.sekolah_id) return
      setSekolahId(p.sekolah_id as string)
      // Nama sekolah untuk pesan WhatsApp kwitansi
      const { data: s } = await supabase.from('sekolah').select('nama').eq('id', p.sekolah_id).maybeSingle()
      setNamaSekolah(((s as { nama: string | null } | null)?.nama ?? '').trim())
    }
    init()
  }, [])

  // ── Load data ─────────────────────────────────────────────────────────────

  // Yang tidak mengikuti filter: tahun ajaran, kelas, bukti menunggu, Tingkat Pelunasan
  useEffect(() => {
    if (!sekolahId) return
    let batal = false
    const bulan = sekarang.getMonth() + 1
    const tahun = sekarang.getFullYear()

    const muat = async () => {
      const [taRes, tagihanRes, verifRes] = await Promise.all([
        supabase
          .from('tahun_ajaran')
          .select(`id, nama, is_aktif, ${TA_PERIODE_SELECT}`)
          .eq('sekolah_id', sekolahId)
          .order('tanggal_mulai', { ascending: false })
          .limit(50),
        supabase
          .from('tagihan')
          .select(SELECT_TAGIHAN)
          .eq('sekolah_id', sekolahId)
          .eq('bulan', bulan)
          .eq('tahun', tahun)
          .limit(500),
        // Semua bukti yang menunggu, bulan apa pun tagihannya — wali bisa membayar
        // tunggakan saja, dan bukti itu tetap harus terlihat oleh bendahara bulan ini
        supabase
          .from('verifikasi_pembayaran')
          .select('id, tagihan_id, nominal_diajukan, created_at, jenis, pilihan, total_dipilih, rencana_lunas, catatan_wali, siswa:siswa_id(id, nama, nis, kelas:kelas_id(id, nama, warna, jenjang)), tagihan:tagihan_id(bulan, tahun)')
          .eq('sekolah_id', sekolahId)
          .eq('status', 'menunggu')
          .order('created_at', { ascending: false })
          .limit(200),
      ])
      if (batal) return

      const semuaTA = (taRes.data ?? []) as unknown as (TahunAjaranLaporan & { is_aktif: boolean })[]
      const aktif   = semuaTA.find(ta => ta.is_aktif) ?? null
      const ringkasan = await muatRingkasanPeriode(sekolahId, aktif, bulan, tahun)
      if (batal) return

      setDataTetap({
        // Tahun ajaran yang belum dimulai belum punya pembayaran menurut tanggalnya
        daftarTA: [
          ...(aktif ? [aktif] : []),
          ...semuaTA.filter(ta => !ta.is_aktif && periodeDariISO(ta.tanggal_mulai) <= periodeIndex(bulan, tahun)),
        ],
        idAktif: aktif?.id ?? null,
        tagihan: (tagihanRes.data ?? []) as unknown as TagihanRow[],
        verif:   (verifRes.data ?? []) as unknown as VerifikasiMenungguRow[],
        ringkasan,
        gagal:   !!(taRes.error ?? tagihanRes.error ?? verifRes.error) || ringkasan.gagal,
      })
    }

    muat()
    return () => { batal = true }
  }, [sekolahId, sekarang, muatUlang])

  const filter = useFilterPembayaran(dataTetap?.daftarTA ?? TANPA_TA, sekarang, siswaId !== '')
  const { periode } = filter

  const { dari, sebelum } = rentangBayar(periode)
  const pembanding        = bulanPembanding(periode)
  const dariBanding       = pembanding ? rentangBayar(pembanding).dari : null
  const siap              = dataTetap !== null
  const kunciPeriode      = `${sekolahId}|${dari}|${sebelum}|${muatUlang}`

  // Riwayat = uang yang masuk pada periode itu menurut tanggal bayarnya, untuk tagihan bulan
  // apa pun. Dulu yang tampil hanya pembayaran tagihan bulan ini, sehingga cicilan
  // tunggakan Agustus yang dibayar Oktober hilang begitu buktinya diverifikasi.
  useEffect(() => {
    // Tahun ajarannya menentukan periode, jadi ditunggu dulu
    if (!sekolahId || !siap) return
    let batal = false

    const muat = async () => {
      const [masukRes, bandingRes] = await Promise.all([
        ambilSemua<PembayaranRecord>((awal, akhir) => {
          let q = supabase.from('pembayaran').select(SELECT_PEMBAYARAN).eq('sekolah_id', sekolahId)
          if (dari)    q = q.gte('tanggal_bayar', dari)
          if (sebelum) q = q.lt('tanggal_bayar', sebelum)
          return q.order('id').range(awal, akhir)
        }),
        // Pembanding tren: uang yang masuk bulan sebelumnya, dengan cara hitung yang sama
        dariBanding && dari
          ? ambilSemua<{ jumlah: number }>((awal, akhir) => supabase
              .from('pembayaran')
              .select('id, jumlah')
              .eq('sekolah_id', sekolahId)
              .gte('tanggal_bayar', dariBanding)
              .lt('tanggal_bayar', dari)
              .order('id')
              .range(awal, akhir))
          : { data: [], error: null },
      ])
      if (batal) return

      const masuk     = masukRes.data
      const idTagihan = [...new Set(masuk.map(p => p.tagihan_id))]
      const [tagihanRes, semuaBayarRes] = await Promise.all([
        ambilPerPotong<TagihanRow>(idTagihan, (ids, awal, akhir) => supabase
          .from('tagihan')
          .select(SELECT_TAGIHAN)
          .in('id', ids)
          .order('id')
          .range(awal, akhir)),
        // Seluruh pembayaran tagihan itu, juga yang masuk bulan lain — untuk "Pembayaran ke-"
        // dan apakah pembayaran ini yang melunasinya
        ambilPerPotong<BayarTagihan>(idTagihan, (ids, awal, akhir) => supabase
          .from('pembayaran')
          .select('id, tagihan_id, jumlah, tanggal_bayar')
          .in('tagihan_id', ids)
          .order('id')
          .range(awal, akhir)),
      ])
      if (batal) return

      // Lengkap atau gagal: total dari data yang terpotong terbaca sebagai angka yang benar
      const gagal = !!(masukRes.error ?? bandingRes.error ?? tagihanRes.error ?? semuaBayarRes.error)
      setMuatan({
        kunci: kunciPeriode, gagal,
        riwayat:    gagal ? [] : susunRiwayat(masuk, new Map(tagihanRes.data.map(t => [t.id, t])), semuaBayarRes.data),
        pembanding: bandingRes.data.reduce((s, p) => s + p.jumlah, 0),
      })
    }

    muat()
    return () => { batal = true }
  }, [sekolahId, siap, dari, sebelum, dariBanding, kunciPeriode])

  // Hasil periode sebelumnya diabaikan selama periode yang sekarang masih dimuat
  const isiPeriode = muatan?.kunci === kunciPeriode ? muatan : null
  const riwayat    = isiPeriode?.riwayat ?? TANPA_RIWAYAT

  const cobaLagi = () => {
    setDataTetap(null)
    setMuatan(null)
    setMuatUlang(n => n + 1)
  }

  // Seluruh riwayat satu siswa — lewat tagihannya, bukan bulan ini saja: tautannya
  // bertuliskan "Lihat semua"
  useEffect(() => {
    if (!sekolahId || !siswaId) return
    let batal = false
    const muat = async () => {
      const [siswaRes, tagihanRes] = await Promise.all([
        supabase.from('siswa').select('id, nama').eq('id', siswaId).eq('sekolah_id', sekolahId).maybeSingle(),
        ambilSemua<TagihanRow>((dari, sampai) => supabase
          .from('tagihan')
          .select(SELECT_TAGIHAN)
          .eq('sekolah_id', sekolahId)
          .eq('siswa_id', siswaId)
          .order('id')
          .range(dari, sampai)),
      ])
      const bayarRes = await ambilPerPotong<PembayaranRecord>(tagihanRes.data.map(t => t.id), (ids, dari, sampai) => supabase
        .from('pembayaran')
        .select(SELECT_PEMBAYARAN)
        .in('tagihan_id', ids)
        .order('id')
        .range(dari, sampai))
      if (batal) return
      // Lengkap atau gagal: riwayat yang terpotong terbaca seolah pembayarannya tidak ada
      const gagal = !!(siswaRes.error ?? tagihanRes.error ?? bayarRes.error)
      setRiwayatSiswa({
        siswaId, gagal,
        nama:    (siswaRes.data as { nama: string } | null)?.nama ?? null,
        riwayat: gagal ? [] : susunRiwayat(bayarRes.data, new Map(tagihanRes.data.map(t => [t.id, t])), bayarRes.data),
      })
    }
    muat()
    return () => { batal = true }
  }, [sekolahId, siswaId, muatUlang])

  // Hasil untuk siswa sebelumnya diabaikan selama siswa yang sekarang masih dimuat
  const dataSiswa = siswaId && riwayatSiswa?.siswaId === siswaId ? riwayatSiswa : null

  const tampilkanSemuaSiswa = () => {
    setCurrentPage(1)
    router.replace('/pembayaran')
  }

  // ── Build display rows ────────────────────────────────────────────────────

  const { displayRows, kelasList } = useMemo(() => {
    const rows: BarisTabel[] = []

    // Baris menunggu verifikasi (bukti transfer dari orang tua, belum diproses admin) — tampil paling atas,
    // di periode yang memuat hari ini. Bukan pemasukan, jadi tidak dihitung di kartu mana pun.
    const bukti = siswaId || memuatHariIni(periode, sekarang) ? dataTetap?.verif ?? [] : []
    for (const v of bukti) {
      if (siswaId && v.siswa?.id !== siswaId) continue
      const kelas   = v.siswa?.kelas
      const pilihan = bacaPilihanTersimpan(v.pilihan)
      const bukti: DisplayRow = {
        key:             `verif_${v.id}`,
        pembayaran_id:   null,
        bisa_edit:       false,
        tagihan_id:      v.tagihan_id,
        siswa_id:        v.siswa?.id ?? '',
        siswa_nama:      v.siswa?.nama ?? '-',
        siswa_nis:       v.siswa?.nis ?? null,
        kelas_id:        kelas?.id ?? '',
        kelas_nama:      kelas?.nama ?? '-',
        kelas_warna:     kelas?.warna ?? '#94A3B8',
        nominal:         v.nominal_diajukan,
        tagihan_total:   v.nominal_diajukan,
        paid_total:      0,
        payment_count:   0,
        metode:          'transfer',
        ke:              null,
        // Satu bukti bisa membayar beberapa bulan sekaligus
        bulan_tagihan:   labelBulanTagihan(pilihan ?? (v.tagihan ? [v.tagihan] : [])) || null,
        effectiveStatus: 'menunggu_verifikasi',
        tanggal:         v.created_at,
        tagihan_status:  'belum_bayar',
        alokasi:         null,
        pilihan,
        cicilan:         v.jenis === 'cicilan'
          ? { totalDipilih: v.total_dipilih ?? v.nominal_diajukan, rencana: v.rencana_lunas, catatan: v.catatan_wali }
          : null,
      }
      rows.push({
        ...barisDari(bukti),
        key:             bukti.key,
        nominal:         bukti.nominal,
        tanggal:         bukti.tanggal,
        effectiveStatus: bukti.effectiveStatus,
        label_bulan:     bukti.bulan_tagihan,
        label_urutan:    'Belum tercatat',
        bagian:          [bukti],
      })
    }

    // Pembayaran yang masuk pada periode itu, atau semua milik satu siswa. Satu siswa pada
    // hari dan metode yang sama = satu baris (lib/gabungPembayaran), terbaru dulu.
    const sumber = siswaId ? dataSiswa?.riwayat ?? [] : riwayat
    const bagian = sumber.map(({ pembayaran: p, tagihan: t, ke, terakhir, paidTotal, count }) => {
      const kelas = t.siswa?.kelas
      const row: DisplayRow = {
        key:             `${t.id}_${p.id}`,
        pembayaran_id:   p.id,
        bisa_edit:       dicatatBendahara(p),
        tagihan_id:      t.id,
        siswa_id:        t.siswa?.id ?? '',
        siswa_nama:      t.siswa?.nama ?? '-',
        siswa_nis:       t.siswa?.nis ?? null,
        kelas_id:        kelas?.id ?? '',
        kelas_nama:      kelas?.nama ?? '-',
        kelas_warna:     kelas?.warna ?? '#94A3B8',
        tagihan_total:   t.total_nominal,
        paid_total:      paidTotal,
        payment_count:   count,
        tagihan_status:  t.status,
        effectiveStatus: terakhir && t.status === 'lunas' ? 'lunas' : 'cicilan',
        nominal:         p.jumlah,
        metode:          p.metode,
        ke,
        bulan_tagihan:   `${BULAN_NAMES[t.bulan]} ${t.tahun}`,
        tanggal:         p.tanggal_bayar,
        alokasi:         p.alokasi,
        pilihan:         null,
        cicilan:         null,
      }
      return {
        row, ke,
        siswaId:   row.siswa_id,
        tanggal:   p.tanggal_bayar,
        metode:    p.metode,
        tagihanId: t.id,
        bulan:     t.bulan,
        tahun:     t.tahun,
        lunas:     row.effectiveStatus === 'lunas',
      }
    })
    const grup = gabungPerHari(bagian).map((g): BarisTabel => ({
      ...barisDari(g[0].row),
      key:             `bayar_${kunciGabung(g[0])}`,
      nominal:         g.reduce((s, b) => s + b.row.nominal, 0),
      tanggal:         g.reduce((akhir, b) => (b.tanggal > akhir ? b.tanggal : akhir), g[0].tanggal),
      effectiveStatus: statusGabung(g),
      label_bulan:     labelBulanTagihan(g),
      label_urutan:    labelUrutan(g),
      bagian:          g.map(b => b.row),
    }))
    grup.sort((a, b) => (b.tanggal ?? '').localeCompare(a.tanggal ?? '') || a.siswa_nama.localeCompare(b.siswa_nama, 'id'))
    rows.push(...grup)

    // Kelas dari tagihan bulan ini dan dari setiap baris riwayat
    const semuaKelas = [
      ...(dataTetap?.tagihan ?? []).map(t => t.siswa?.kelas),
      ...riwayat.map(r => r.tagihan.siswa?.kelas),
      ...(dataTetap?.verif ?? []).map(v => v.siswa?.kelas),
    ].filter((k): k is NonNullable<typeof k> => !!k)
    const kelasList = Array.from(new Map(semuaKelas.map(k => [k.id, k])).values())
      .sort((a, b) =>
        a.jenjang.localeCompare(b.jenjang, 'id', { numeric: true }) ||
        a.nama.localeCompare(b.nama, 'id', { numeric: true })
      )

    return { displayRows: rows, kelasList }
  }, [dataTetap, riwayat, siswaId, dataSiswa, periode, sekarang])

  // Kelas yang dipilih di periode lain bisa tidak ada di sini; tanpa ini tabelnya kosong
  // karena pilihan yang tidak terlihat
  const kelasDipilih = kelasList.some(k => k.id === filterKelas) ? filterKelas : 'semua'

  // ── Kwitansi ──────────────────────────────────────────────────────────────

  // Kwitansi untuk baris-baris yang tampil — dimuat ulang setiap riwayatnya berubah
  const kunciBayar = useMemo(
    () => displayRows.flatMap(r => r.bagian.flatMap(b => (b.pembayaran_id ? [b.pembayaran_id] : []))).sort().join(','),
    [displayRows],
  )
  useEffect(() => {
    if (!sekolahId || !kunciBayar) return
    let batal = false
    petaKwitansi(sekolahId, kunciBayar.split(',')).then(peta => { if (!batal) setKwitansiPer(peta) })
    return () => { batal = true }
  }, [sekolahId, kunciBayar])

  // Kotak cari berisi nomor kwitansi: dicari di seluruh kwitansi sekolah, periode apa pun
  const nomorCari = siswaId ? null : bacaNomorKwitansi(search)
  useEffect(() => {
    if (!sekolahId || !nomorCari) return
    let batal = false
    muatKwitansi(sekolahId, { nomor: nomorCari }).then(r => {
      if (batal) return
      setCariKwitansi(r.error !== null
        ? { nomor: nomorCari, status: 'gagal', hasil: null, galat: r.error }
        : { nomor: nomorCari, status: 'siap', hasil: r.data, galat: '' })
    })
    return () => { batal = true }
  }, [sekolahId, nomorCari, muatUlang])
  // Hasil untuk nomor sebelumnya dianggap masih memuat
  const hasilCari = !nomorCari ? null
    : cariKwitansi?.nomor === nomorCari ? cariKwitansi
    : { nomor: nomorCari, status: 'memuat' as const, hasil: null, galat: '' }

  const bukaKwitansi = async (id: string) => {
    setKwitansiGalat('')
    setKwitansiMuat(id)
    const r = await muatKwitansi(sekolahId, { id })
    setKwitansiMuat(null)
    if (r.error !== null) { setKwitansiGalat(r.error); return }
    if (!r.data) { setKwitansiGalat('Kwitansi tidak ditemukan.'); return }
    setKwitansiBuka(r.data)
  }

  // ── Stats ─────────────────────────────────────────────────────────────────

  const stats = useMemo(() => {
    // Tingkat pelunasan dan sisanya tidak mengikuti filter: seluruh tahun ajaran aktif —
    // tunggakan bulan-bulan sebelumnya digabung dengan tagihan bulan ini sejak terbit —
    // hitungan yang sama dengan card "Total tagihan periode ini" di Tagihan Aktif
    // (lib/ringkasanPeriode). Persen = uang masuk ÷ nilai tagihan.
    const { total, masuk } = dataTetap?.ringkasan ?? RINGKASAN_PERIODE_KOSONG
    const pctLunas      = total > 0 ? Math.round(masuk / total * 100) : 0
    const sisBelumMasuk = Math.max(0, total - masuk)
    // Pemasukan = uang yang masuk pada periode itu, tagihan bulan apa pun — sama dengan isi
    // tabel dan Total pemasukan Laporan. Dipilah menurut CARA uang masuk, bukan metodenya
    // (keputusan user 7 Des 2026): Gateway = dibayar orang tua lewat tautan bayar SiKu;
    // Manual = dicatat sekolah atau bukti transfer yang diverifikasi, termasuk QRIS/transfer
    // yang dibayar langsung di sekolah.
    const pembayaran    = riwayat.map(r => r.pembayaran)
    const gatewayTotal  = pembayaran.filter(lewatGateway).reduce((s,p) => s + p.jumlah, 0)
    const totalPemasukan = pembayaran.reduce((s,p) => s + p.jumlah, 0)
    const manualTotal   = totalPemasukan - gatewayTotal
    const nilaiBanding  = isiPeriode?.pembanding ?? 0
    const trendPct = nilaiBanding > 0
      ? Math.round(((totalPemasukan - nilaiBanding) / nilaiBanding) * 100)
      : totalPemasukan > 0 ? 100 : 0
    const trendUp = trendPct >= 0
    return {
      pctLunas, gatewayTotal, manualTotal, totalPemasukan, sisBelumMasuk, trendPct, trendUp, nilaiBanding,
      bulanan: ringkasBulanan(pembayaran, periode, sekarang),
    }
  }, [riwayat, isiPeriode, dataTetap, periode, sekarang])

  // Di periode bawaan kalimatnya tetap "bulan ini" dan "bulan lalu"
  const keteranganPeriode = filter.bawaan ? 'bulan ini' : periode.keterangan
  const namaPembanding    = filter.bawaan ? 'bulan lalu' : pembanding?.label ?? ''
  // Label kartu Tren, juga dipakai kerangkanya; null = kartu Rata-rata per bulan
  const bulanTren: [string, string] | null = !pembanding ? null
    : filter.bawaan ? [`Bulan ini (${periode.label.split(' ')[0]})`, `Bulan lalu (${pembanding.label.split(' ')[0]})`]
    : [periode.label, pembanding.label]

  // ── Filter ────────────────────────────────────────────────────────────────

  const filtered = useMemo(() => {
    return displayRows.filter(row => {
      if (filterMetode !== 'semua' && row.metode !== filterMetode) return false
      // Riwayat satu siswa: pilihan kelas dan kotak cari tidak tampil, jadi tidak menyaring
      if (siswaId) return true
      if (kelasDipilih !== 'semua' && row.kelas_id !== kelasDipilih) return false
      // Nomor kwitansi: baris-baris pembayaran kwitansi itu yang ada di periode ini
      if (nomorCari) return row.bagian.some(b => !!b.pembayaran_id && kwitansiPer.get(b.pembayaran_id)?.nomor === nomorCari)
      if (search) {
        const q = search.toLowerCase()
        if (!row.siswa_nama.toLowerCase().includes(q) && !(row.siswa_nis ?? '').toLowerCase().includes(q)) return false
      }
      return true
    })
  }, [displayRows, kelasDipilih, filterMetode, search, siswaId, nomorCari, kwitansiPer])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage   = Math.min(currentPage, totalPages)
  const paginated  = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const goToPage   = (p: number) => setCurrentPage(Math.max(1, Math.min(p, totalPages)))

  // ── Edit ──────────────────────────────────────────────────────────────────

  const bukaEdit = (row: DisplayRow) => { setKabar(''); setPilihEdit(null); setEdit(row) }

  /** Pensil: satu pembayaran langsung dibuka; baris gabungan memilih bulan tagihannya dulu */
  const tekanPensil = (row: BarisTabel) => {
    const bisa = row.bagian.filter(b => b.bisa_edit)
    if (bisa.length === 1) bukaEdit(bisa[0])
    else if (bisa.length > 1) { setKabar(''); setPilihEdit(row) }
  }

  /** `hasil` null = ditutup tanpa menyimpan; `usang` = data di halaman ini mungkin sudah berubah */
  const tutupEdit = (hasil: HasilEdit | null, usang: boolean) => {
    const nama = edit?.siswa_nama ?? ''
    setEdit(null)
    if (!hasil && !usang) return
    setMuatUlang(n => n + 1)
    if (!hasil) return
    if (hasil.aksi === 'hapus') { setKabar(`Pembayaran ${nama} sudah dihapus.`); return }
    // Tabel mengikuti tanggal bayar, jadi baris yang tanggalnya pindah bisa tidak tampil di sini
    const waktu    = `${hasil.tanggal}T00:00:00+07:00`
    const tampil   = siswaId !== '' || ((!dari || waktuMs(waktu) >= waktuMs(dari)) && (!sebelum || waktuMs(waktu) < waktuMs(sebelum)))
    const [y, b, h] = hasil.tanggal.split('-').map(Number)
    setKabar(`Pembayaran ${nama} sudah diubah${hasil.jumlahBaris > 1 ? ` dan kini mencakup ${hasil.jumlahBaris} bulan tagihan` : ''}.`
      + (tampil ? '' : ` Tanggal bayarnya sekarang ${h} ${BULAN_NAMES[b]} ${y}, jadi tidak tampil di periode ini. Pilih periode ${BULAN_NAMES[b]} ${y} untuk melihatnya.`))
  }

  // ── Modal ─────────────────────────────────────────────────────────────────

  const closeModal = () => { setModal(null); setSavedOk(false); setSaveError('') }

  const handleSimpan = async () => {
    if (!modal) return
    const jumlah    = parseInt(jumlahBayar.replace(/\D/g, ''), 10)
    const remaining = modal.tagihan_total - modal.paid_total
    if (!jumlah || jumlah <= 0) { setSaveError('Masukkan jumlah pembayaran yang valid.'); return }
    if (jumlah > remaining)     { setSaveError(`Jumlah melebihi sisa tagihan (${formatRp(remaining)}).`); return }

    setSaving(true); setSaveError('')

    const { error: e1 } = await supabase.from('pembayaran').insert({
      tagihan_id:   modal.tagihan_id,
      siswa_id:     modal.siswa_id,
      sekolah_id:   sekolahId,
      jumlah,
      metode:       metodeBayar,
      tanggal_bayar: new Date(tanggalBayar).toISOString(),
      catatan:      keterangan.trim() || null,
      status:       'terkonfirmasi',
    })

    if (e1) { setSaveError(e1.message); setSaving(false); return }

    // Status tagihan dihitung database dari pembayaran yang tercatat (trigger
    // pembayaran_segarkan_status), bukan ditulis dari sini

    // Riwayat dibaca menurut tanggal bayar, jadi dimuat ulang — tanggal yang dipilih bisa
    // jatuh di bulan lain
    setMuatUlang(n => n + 1)

    setSaving(false)
    setSavedOk(true)
    setTimeout(closeModal, 1200)
  }

  // ── Render ────────────────────────────────────────────────────────────────

  if (!dataTetap || (siswaId && !dataSiswa)) return <SkeletonPembayaran />

  // Uang bisa masuk untuk tunggakan sebelum tagihan bulan ini terbit. Riwayat satu siswa
  // tetap tampil tanpa data bulan ini, supaya tombol kembalinya selalu ada. Periode lain
  // yang kosong cukup disebut di tabelnya.
  const hasData = dataTetap.tagihan.length > 0 || displayRows.length > 0 || siswaId !== '' || !filter.bawaan
  const gagal   = dataTetap.gagal || isiPeriode?.gagal === true

  // Gagal memuat menggantikan seluruh tabel: bukti yang menunggu saja, tanpa pembayarannya,
  // terbaca seolah siswa ini belum pernah membayar
  const gagalSiswa  = dataSiswa?.gagal === true
  const pesanKosong = gagalSiswa ? 'Riwayat siswa ini gagal dimuat. Muat ulang halaman untuk mencoba lagi.'
    : nomorCari ? (hasilCari?.hasil
      ? 'Pembayaran kwitansi ini tidak ada di periode yang dipilih (atau sudah dihapus). Buka kwitansinya lewat tombol di atas.'
      : 'Tidak ada pembayaran dengan nomor kwitansi ini.')
    : displayRows.length > 0 ? 'Tidak ada data yang sesuai filter.'
    : !dataSiswa ? `Belum ada pembayaran${periode.bulan ? ` pada ${periode.keterangan}` : ''}.`
    : dataSiswa.nama === null ? 'Siswa tidak ditemukan.'
    : `Belum ada pembayaran dari ${dataSiswa.nama}.`

  return (
    <div className="dashboard-content">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div style={{ marginBottom: '1.5rem' }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:'0.75rem' }}>
          {/* Judul yang mengalah saat filternya melebar, sama dengan HeaderLaporan */}
          <div style={{ display:'flex', alignItems:'center', gap:'1rem', flex:'1 1 340px', minWidth:0 }}>
            <div style={{ width:60, height:60, background:'#1A2C4E', borderRadius:14, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, boxShadow:'2px 3px 10px rgba(18, 47, 102, 0.54)' }}>
              <Banknote size={30} color="#ffffff" />
            </div>
            <div>
              <h1 style={{ fontSize:'1.8rem', fontWeight:700, color:'var(--navy-dark)', fontFamily:'var(--font-dm-sans), sans-serif', margin:0, lineHeight:1.2 }}>
                Pembayaran
              </h1>
              <p style={{ fontSize:'1rem', fontWeight:600, color:'var(--text-muted)', margin:'0.2rem 0 0' }}>
                Rekam jejak seluruh transaksi pembayaran siswa
              </p>
            </div>
          </div>
          {/* Riwayat satu siswa selalu semua bulan. Tanpa data tahun ajaran, pilihannya tidak lengkap. */}
          {!siswaId && !dataTetap.gagal && (
            <div style={{ display:'flex', justifyContent:'flex-end', marginLeft:'auto' }}>
              <FilterPembayaran filter={filter} idAktif={dataTetap.idAktif} saatGanti={() => setCurrentPage(1)} />
            </div>
          )}
        </div>
      </div>

      {kabar && (
        <div role="status" style={{ display:'flex', alignItems:'flex-start', gap:10, background:'#F0FDF4', border:'1.5px solid #BBF7D0', borderRadius:10, padding:'0.75rem 1rem', marginBottom:'1.25rem', fontSize:'0.85rem', fontWeight:600, color:'#166534', lineHeight:1.5 }}>
          <CheckCircle2 size={17} style={{ flexShrink:0, marginTop:2 }} />
          <span style={{ flex:1, minWidth:0 }}>{kabar}</span>
          <button type="button" onClick={() => setKabar('')} aria-label="Tutup pemberitahuan" className="fp-tekan"
            style={{ background:'none', border:'none', padding:2, display:'flex', color:'#166534', cursor:'pointer', flexShrink:0 }}>
            <X size={16} />
          </button>
        </div>
      )}

      {/* ── Main content ───────────────────────────────────────────────────── */}
      {gagal ? (

        <div role="alert" style={{ background:'#fff', borderRadius:14, border:'1.5px solid #E2E8F0', borderLeft:'28px solid #1A2C4E', padding:'4rem 2rem', display:'flex', flexDirection:'column', alignItems:'center', gap:'1rem', textAlign:'center', boxShadow:'0 1px 3px rgba(0,0,0,0.07)' }}>
          <div>
            <div style={{ fontWeight:700, fontSize:'1.05rem', color:'#0F172A', marginBottom:4 }}>Data pembayaran gagal dimuat</div>
            <div style={{ fontSize:'0.875rem', color:'#64748B', fontWeight:500 }}>Periksa koneksi internet, lalu coba lagi.</div>
          </div>
          <button type="button" onClick={cobaLagi} className="fp-tekan"
            style={{ background:'#1A2C4E', color:'#fff', border:'none', borderRadius:8, padding:'0.55rem 1.1rem', fontSize:'0.82rem', fontWeight:700, cursor:'pointer', fontFamily:'inherit' }}>
            Coba lagi
          </button>
        </div>

      ) : !isiPeriode ? (

        <div aria-busy="true">
          <span role="status" className="skeleton-sr">Memuat pembayaran…</span>
          <IsiSkeletonPembayaran keterangan={keteranganPeriode} bulanTren={bulanTren} />
        </div>

      ) : !hasData ? (

        /* ── Empty state ───────────────────────────────────────────────────── */
        <div style={{ background:'#fff', borderRadius:14, border:'1.5px solid #E2E8F0', borderLeft:'28px solid #1A2C4E', padding:'4rem 2rem', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:'0.875rem', minHeight:260, boxShadow:'0 1px 3px rgba(0,0,0,0.07)' }}>
          <div style={{ width:64, height:64, borderRadius:16, background:'#F1F5F9', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <Banknote size={30} color="#94A3B8" />
          </div>
          <div style={{ textAlign:'center' }}>
            <div style={{ fontWeight:700, fontSize:'1.05rem', color:'#0F172A', marginBottom:4 }}>
              Belum ada ringkasan periode ini
            </div>
            <div style={{ fontSize:'0.875rem', color:'#94A3B8', fontWeight:500 }}>
              Rekap nominal dan kondisi pembayaran {periode.keterangan}
            </div>
          </div>
        </div>

      ) : (
        <>
          {/* ── Stat wrapper card ────────────────────────────────────────────── */}
          <div style={{ background:'#fff', borderRadius:14, border:'1.5px solid #E2E8F0', borderLeft:'28px solid #1A2C4E', boxShadow:'0 1px 3px rgba(0,0,0,0.07)', padding:'1.25rem 1.5rem', marginBottom:'1.25rem' }}>

            {/* Header ringkasan */}
            <div style={{ display:'flex', alignItems:'center', gap:'0.875rem', marginBottom:'1.25rem' }}>
              <div style={{ width:48, height:48, background:'#1A2C4E', borderRadius:12, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                <Banknote size={22} color="#ffffff" />
              </div>
              <div>
                <div style={{ fontWeight:800, fontSize:'1rem', color:'#0F172A', lineHeight:1.2 }}>Ringkasan periode ini</div>
                <div style={{ fontSize:'0.8rem', color:'#94A3B8', fontWeight:500, marginTop:2 }}>Rekap nominal dan kondisi pembayaran {keteranganPeriode}</div>
              </div>
            </div>

            {/* Stat row */}
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:'0.875rem' }}>

            {/* Total Pemasukan */}
            <div style={{ background:'#fff', borderRadius:12, padding:'1.25rem', border:'1px solid #F1F5F9', boxShadow:'0 2px 10px #3244736e' }}>
              <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', marginBottom:'0.5rem' }}>
                <span style={{ fontSize:'1rem', fontWeight:600, color:'#94A3B8' }}>Total pemasukan</span>
                <TrendingUp size={22} color="#1A2C4E" />
              </div>
              <div style={{ fontSize:'1.65rem', fontWeight:800, color:'#0F172A', lineHeight:1.1, marginBottom:'0.75rem' }}>
                {formatRp(stats.totalPemasukan)}
              </div>
              <div style={{ height:1, background:'#E2E8F0', marginBottom:'0.875rem' }} />
              <div style={{ display:'flex', gap:'0.5rem' }}>
                <div style={{ flex:1, background:'#1A2C4E', borderRadius:10, padding:'0.6rem 0.75rem' }}>
                  <div style={{ fontSize:'0.82rem', fontWeight:700, color:'#fff', marginBottom:'0.2rem' }}>● Gateway</div>
                  <div style={{ fontSize:'0.72rem', color:'rgba(255,255,255,0.6)', fontWeight:600 }}>{formatRp(stats.gatewayTotal)}</div>
                </div>
                <div style={{ flex:1, background:'#1A2C4E', borderRadius:10, padding:'0.6rem 0.75rem' }}>
                  <div style={{ fontSize:'0.82rem', fontWeight:700, color:'#fff', marginBottom:'0.2rem' }}>● Manual</div>
                  <div style={{ fontSize:'0.72rem', color:'rgba(255,255,255,0.6)', fontWeight:600 }}>{formatRp(stats.manualTotal)}</div>
                </div>
              </div>
            </div>

            {/* Tingkat Pelunasan */}
            <div style={{ background:'#ffffff', borderRadius:12, padding:'1.1rem', boxShadow:'0 2px 10px #3244736e' }}>
              <div style={{ display:'flex', alignItems:'center', gap:'0.6rem', marginBottom:'0.75rem' }}>
                <span style={{ fontSize:'1rem', fontWeight:600, color:'#94A3B8' }}>Tingkat Pelunasan</span>
              </div>
              <div style={{ fontSize:'2rem', fontWeight:800, color:'#0F172A', lineHeight:1, marginBottom:'0.5rem' }}>
                {stats.pctLunas}%
              </div>
              <div style={{ height:15, background:'#F1F5F9', borderRadius:99, overflow:'hidden', marginBottom:'0.5rem' }}>
                <div style={{ height:'100%', width:`${stats.pctLunas}%`, background:'#10B981', borderRadius:99, transition:'width 0.5s' }} />
              </div>
              <div style={{ fontSize:'0.9rem', color:'#64748B', fontWeight:600 }}>
                Sisa belum masuk: {formatRp(stats.sisBelumMasuk)}
              </div>
              <div style={{ fontSize:'0.75rem', color:'#94A3B8', fontWeight:500, marginTop:'0.35rem' }}>
                Posisi saat ini, tidak mengikuti filter
              </div>
            </div>

            {/* Satu bulan: dibanding bulan sebelumnya. Lebih panjang: rata-rata per bulan. */}
            {bulanTren ? (
              <div style={{ background:'#fff', borderRadius:12, padding:'1.25rem', border:'1px solid #F1F5F9', boxShadow:'0 2px 10px #3244736e' }}>
                <div style={{ marginBottom:'0.5rem' }}>
                  <span style={{ fontSize:'1rem', fontWeight:600, color:'#94A3B8' }}>Tren bulanan</span>
                </div>
                <div style={{ fontSize:'1.85rem', fontWeight:800, color: stats.trendUp ? '#16A34A' : '#DC2626', lineHeight:1, marginBottom:'0.25rem' }}>
                  {stats.trendUp ? '↗' : '↘'} {Math.abs(stats.trendPct)}%
                </div>
                <div style={{ fontSize:'0.78rem', color:'#64748B', fontWeight:500, marginBottom:'0.875rem' }}>
                  Lebih {stats.trendUp ? 'tinggi' : 'rendah'} dari {namaPembanding}
                </div>
                <KotakDuaBaris
                  atas={{ label: bulanTren[0], nilai: formatRpShort(stats.totalPemasukan) }}
                  bawah={{ label: bulanTren[1], nilai: formatRpShort(stats.nilaiBanding) }}
                />
              </div>
            ) : (
              <div style={{ background:'#fff', borderRadius:12, padding:'1.25rem', border:'1px solid #F1F5F9', boxShadow:'0 2px 10px #3244736e' }}>
                <div style={{ marginBottom:'0.5rem' }}>
                  <span style={{ fontSize:'1rem', fontWeight:600, color:'#94A3B8' }}>Rata-rata per bulan</span>
                </div>
                <div style={{ fontSize:'1.65rem', fontWeight:800, color:'#0F172A', lineHeight:1.1, marginBottom:'0.25rem' }}>
                  {formatRp(stats.bulanan.rataRata)}
                </div>
                <div style={{ fontSize:'0.78rem', color:'#64748B', fontWeight:500, marginBottom:'0.875rem' }}>
                  {stats.bulanan.awal && stats.bulanan.akhir
                    ? labelRentangBulan(stats.bulanan.awal, stats.bulanan.akhir)
                    : 'Belum ada bulan yang dihitung'}
                </div>
                <KotakDuaBaris
                  atas={stats.bulanan.tertinggi
                    ? { label: `Tertinggi (${BULAN_NAMES[stats.bulanan.tertinggi.bulan]} ${stats.bulanan.tertinggi.tahun})`, nilai: formatRpShort(stats.bulanan.tertinggi.jumlah) }
                    : { label: 'Tertinggi', nilai: '-' }}
                  bawah={{ label: 'Jumlah bulan', nilai: `${stats.bulanan.jumlahBulan} bulan` }}
                />
              </div>
            )}
            </div>{/* end stat grid */}
          </div>{/* end wrapper card */}

          {/* ── Table card ───────────────────────────────────────────────────── */}
          <div style={{ background:'#fff', borderRadius:14, boxShadow:'0 1px 3px rgba(0,0,0,0.08)', border:'1px solid #F1F5F9', overflow:'hidden' }}>

            {/* Filter row */}
            <div style={{ display:'flex', gap:'0.6rem', padding:'0.875rem 1rem', borderBottom:'1px solid #F1F5F9', flexWrap:'wrap', alignItems:'center' }}>
              {!dataSiswa && (
                <div style={{ position:'relative' }}>
                  <select value={kelasDipilih} onChange={e => { setFilterKelas(e.target.value); setCurrentPage(1) }}
                    style={{ appearance:'none', background:'#ffffff', border:'1.5px solid #E2E8F0', borderRadius:8, padding:'0.45rem 2rem 0.45rem 0.75rem', fontSize:'0.82rem', fontWeight:600, color:'#0F172A', cursor:'pointer', minWidth:130 }}>
                    <option value="semua">Semua kelas</option>
                    {kelasList.map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
                  </select>
                  <SelectArrow />
                </div>
              )}

              <div style={{ position:'relative' }}>
                <select value={filterMetode} onChange={e => { setFilterMetode(e.target.value); setCurrentPage(1) }}
                  style={{ appearance:'none', background:'#ffffff', border:'1.5px solid #E2E8F0', borderRadius:8, padding:'0.45rem 2rem 0.45rem 0.75rem', fontSize:'0.82rem', fontWeight:600, color:'#0F172A', cursor:'pointer', minWidth:140 }}>
                  <option value="semua">Semua metode</option>
                  {METODE_OPTIONS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                <SelectArrow />
              </div>

              {dataSiswa ? (
                <div style={{ display:'flex', alignItems:'center', gap:'0.75rem', flexWrap:'wrap', marginLeft:'auto' }}>
                  <span style={{ display:'inline-flex', alignItems:'center', gap:7, fontSize:'0.85rem', color:'#475569', fontWeight:500 }}>
                    <History size={15} color="#1A2C4E" style={{ flexShrink:0 }} />
                    <span>Riwayat <strong style={{ color:'#1A2C4E' }}>{dataSiswa.nama ?? 'siswa'}</strong>, semua bulan</span>
                  </span>
                  <button type="button" onClick={tampilkanSemuaSiswa} className="fp-tekan"
                    style={{ display:'inline-flex', alignItems:'center', gap:6, background:'#fff', border:'1.5px solid #1A2C4E', borderRadius:8, padding:'0.4rem 0.75rem', fontSize:'0.8rem', fontWeight:700, color:'#1A2C4E', cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap' }}>
                    <X size={14} /> Tampilkan semua siswa
                  </button>
                </div>
              ) : (
                <div style={{ position:'relative', marginLeft:'auto' }}>
                  <Search size={15} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'#94A3B8' }} />
                  <input
                    value={search}
                    onChange={e => { setSearch(e.target.value); setCurrentPage(1) }}
                    placeholder="Cari nama siswa atau nomor kwitansi (KW-…)"
                    style={{ width:'100%', minWidth: 400, paddingLeft:32, paddingRight:10, paddingTop:'0.45rem', paddingBottom:'0.45rem', border:'2px solid #b3b7bc', borderRadius:8, fontSize:'0.85rem', outline:'none', boxSizing:'border-box', background:'#ffffff' }}
                  />
                </div>
              )}
            </div>

            {/* Hasil cari nomor kwitansi — di periode mana pun pembayarannya */}
            {hasilCari && (
              <div style={{ margin:'0 1rem 0.75rem', border:'1.5px solid #E2E8F0', borderRadius:10, padding:'0.75rem 1rem', display:'flex', alignItems:'center', gap:'0.75rem', flexWrap:'wrap', fontSize:'0.82rem' }}>
                <ReceiptText size={18} color="#1A2C4E" style={{ flexShrink:0 }} />
                {hasilCari.status === 'memuat' ? (
                  <span style={{ color:'#64748B' }}>Mencari kwitansi {hasilCari.nomor}…</span>
                ) : hasilCari.status === 'gagal' ? (
                  <span style={{ color:'#DC2626', fontWeight:600 }}>{hasilCari.galat}</span>
                ) : !hasilCari.hasil ? (
                  <span style={{ color:'#B91C1C', fontWeight:600 }}>Kwitansi {hasilCari.nomor} tidak ditemukan di sekolah ini.</span>
                ) : (
                  <>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontWeight:700, color:'#0F172A' }}>
                        {hasilCari.hasil.data.nomor} · {hasilCari.hasil.data.namaSiswa}{hasilCari.hasil.data.kelas ? ` (${hasilCari.hasil.data.kelas})` : ''}
                      </div>
                      <div style={{ color:'#64748B', fontSize:'0.76rem', marginTop:2 }}>
                        {formatRp(hasilCari.hasil.data.total)} · dibayar {tanggalKwitansi(hasilCari.hasil.data.tanggalBayar)}
                        {hasilCari.hasil.tanda && (
                          <span style={{ marginLeft:6, background:'#FEE2E2', color:'#B91C1C', borderRadius:20, padding:'0.1rem 0.5rem', fontWeight:700, fontSize:'0.7rem' }}>
                            {hasilCari.hasil.tanda === 'dibatalkan' ? 'Dibatalkan' : 'Diubah sesudah terbit'}
                          </span>
                        )}
                      </div>
                    </div>
                    <button type="button" onClick={() => setKwitansiBuka(hasilCari.hasil)} className="fp-tekan"
                      style={{ display:'inline-flex', alignItems:'center', gap:6, background:'#1A2C4E', color:'#fff', border:'none', borderRadius:8, padding:'0.45rem 0.8rem', fontSize:'0.78rem', fontWeight:700, cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap' }}>
                      <ReceiptText size={14} /> Lihat kwitansi
                    </button>
                  </>
                )}
              </div>
            )}

            {kwitansiGalat && (
              <div role="alert" style={{ margin:'0 1rem 0.75rem', display:'flex', alignItems:'center', gap:8, background:'#FEF2F2', border:'1.5px solid #FECACA', borderRadius:10, padding:'0.6rem 0.9rem', fontSize:'0.8rem', fontWeight:600, color:'#B91C1C' }}>
                <AlertTriangle size={15} style={{ flexShrink:0 }} />
                <span style={{ flex:1 }}>{kwitansiGalat}</span>
                <button type="button" onClick={() => setKwitansiGalat('')} aria-label="Tutup" style={{ background:'none', border:'none', padding:2, display:'flex', color:'#B91C1C', cursor:'pointer' }}>
                  <X size={15} />
                </button>
              </div>
            )}

            {/* Table */}
            {gagalSiswa || filtered.length === 0 ? (
              <div style={{ padding:'3rem', textAlign:'center', color:'#94A3B8', fontSize:'0.875rem' }}>
                {pesanKosong}
              </div>
            ) : (
              <div style={{ overflowX:'auto', padding:'0 1rem' }}>
                <table style={{ width:'100%', borderCollapse:'collapse', minWidth:790 }}>
                  <thead>
                    <tr style={{ background:'#1A2C4E' }}>
                      {(['Tanggal', 'Nama', 'Kelas', 'Nominal', 'Metode', 'Ke-', 'Status', 'Detail'] as const).map((h, i, arr) => (
                        <th key={h} style={{ padding:'0.5rem 1rem', textAlign:'left', fontSize:'0.75rem', fontWeight:700, color:'#fff', whiteSpace:'nowrap', borderRadius: i === 0 ? '8px 0 0 8px' : i === arr.length - 1 ? '0 8px 8px 0' : undefined }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {paginated.map(row => {
                      const cfg       = STATUS_CFG[row.effectiveStatus]
                      const metodeCfg = row.metode ? (METODE_BADGE[row.metode] ?? { label: row.metode, bg:'#F1F5F9', color:'#64748B' }) : null
                      const initials  = getInitials(row.siswa_nama)

                      return (
                        <tr key={row.key}
                          style={{ borderBottom:'1px solid #F8FAFC', transition:'background 0.1s' }}
                          onMouseEnter={e => (e.currentTarget as HTMLTableRowElement).style.background = '#FAFBFF'}
                          onMouseLeave={e => (e.currentTarget as HTMLTableRowElement).style.background = ''}
                        >
                          <td style={{ padding:'0.7rem 0.875rem', fontSize:'0.8rem', color:'#64748B', fontWeight:600, whiteSpace:'nowrap' }}>
                            {row.tanggal
                              ? new Date(row.tanggal).toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'2-digit' })
                              : <span style={{ color:'#CBD5E1' }}>—</span>}
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem' }}>
                            <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
                              <div style={{ width:30, height:30, borderRadius:'50%', background: row.kelas_warna, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, fontSize:'0.62rem', fontWeight:800, color:'#fff' }}>
                                {initials}
                              </div>
                              <span style={{ fontWeight:700, fontSize:'0.85rem', color:'#0F172A' }}>{row.siswa_nama}</span>
                            </div>
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem' }}>
                            <span style={{ background: row.kelas_warna + '22', color: row.kelas_warna, borderRadius:6, padding:'0.2rem 0.55rem', fontSize:'0.73rem', fontWeight:700, whiteSpace:'nowrap' }}>
                              {row.kelas_nama}
                            </span>
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem', fontSize:'0.85rem', fontWeight:700, color:'#0F172A', maxWidth:280 }}>
                            <div style={{ whiteSpace:'nowrap' }}>{formatRp(row.nominal)}</div>
                            {row.cicilan && (
                              <div style={{ fontSize:'0.7rem', fontWeight:700, color:'#1D4ED8', marginTop:2, whiteSpace:'nowrap' }}>
                                Cicilan dari {formatRp(row.cicilan.totalDipilih)} &middot; sisa {formatRp(row.cicilan.totalDipilih - row.nominal)}
                              </div>
                            )}
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem' }}>
                            {metodeCfg
                              ? <span style={{ background: metodeCfg.bg, color: metodeCfg.color, borderRadius:20, padding:'0.2rem 0.6rem', fontSize:'0.72rem', fontWeight:700 }}>{metodeCfg.label}</span>
                              : <span style={{ color:'#CBD5E1' }}>—</span>}
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem', fontSize:'0.8rem', color:'#475569', fontWeight:600, whiteSpace:'nowrap' }}>
                            {/* "Pembayaran ke-" dihitung per tagihan, jadi bulan tagihannya disebut —
                                tanpa itu urutan 1, 2, lalu 1 lagi untuk siswa yang sama membingungkan */}
                            {row.label_bulan ? (
                              <>
                                {/* Beberapa bulan sekaligus boleh turun baris, supaya tabel tidak melebar */}
                                <div style={{ color:'#0F172A', fontWeight:700, whiteSpace:'normal', minWidth:180, maxWidth:320 }}>Tagihan {row.label_bulan}</div>
                                <div style={{ fontSize:'0.72rem', color:'#64748B', fontWeight:500, marginTop:1 }}>
                                  {row.label_urutan}
                                </div>
                              </>
                            ) : <span style={{ color:'#CBD5E1' }}>—</span>}
                          </td>

                          <td style={{ padding:'0.7rem 0.875rem' }}>
                            <span style={{ background: cfg.bg, color: cfg.color, borderRadius:20, padding:'0.25rem 0.65rem', fontSize:'0.72rem', fontWeight:700, whiteSpace:'nowrap' }}>
                              {cfg.label}
                            </span>
                          </td>

                          <td style={{ padding:'0.7rem 1rem' }}>
                            <div style={{ display:'flex', gap:6 }}>
                              <button type="button" onClick={() => setDetail(row)}
                                title="Lihat komponen yang dibayar" aria-label={`Lihat komponen yang dibayar ${row.siswa_nama}`} className="fp-tekan"
                                style={{ width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'1px solid #E2E8F0', borderRadius:8, cursor:'pointer', color:'#64748B', padding:0 }}>
                                <Eye size={14} />
                              </button>
                              {row.bagian.some(b => b.bisa_edit) && (
                                <button type="button" onClick={() => tekanPensil(row)}
                                  title="Edit atau hapus pembayaran" aria-label={`Edit atau hapus pembayaran ${row.siswa_nama}`} className="fp-tekan"
                                  style={{ width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'1px solid #E2E8F0', borderRadius:8, cursor:'pointer', color:'#64748B', padding:0 }}>
                                  <Pencil size={14} />
                                </button>
                              )}
                              {/* Satu tombol per kwitansi: dua kali catat di hari yang sama = dua kwitansi */}
                              {[...new Map(row.bagian.flatMap(b => {
                                const kw = b.pembayaran_id ? kwitansiPer.get(b.pembayaran_id) : undefined
                                return kw ? [[kw.id, kw] as const] : []
                              })).values()].map(kw => {
                                return (
                                  <button key={kw.id} type="button" onClick={() => { void bukaKwitansi(kw.id) }} disabled={kwitansiMuat !== null}
                                    title={`Kwitansi ${kw.nomor}`} aria-label={`Kwitansi ${kw.nomor} ${row.siswa_nama}`} className="fp-tekan"
                                    style={{ width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'1px solid #E2E8F0', borderRadius:8, cursor: kwitansiMuat ? 'wait' : 'pointer', color:'#1A2C4E', padding:0, opacity: kwitansiMuat === kw.id ? 0.5 : 1 }}>
                                    <ReceiptText size={14} />
                                  </button>
                                )
                              })}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'0.875rem 1rem', borderTop:'1px solid #F1F5F9', flexWrap:'wrap', gap:'0.5rem' }}>
                <span style={{ fontSize:'0.78rem', color:'#64748B', fontWeight:600 }}>
                  {(safePage-1)*PAGE_SIZE+1}–{Math.min(safePage*PAGE_SIZE, filtered.length)} dari {filtered.length} transaksi
                </span>
                <div style={{ display:'flex', gap:'0.35rem', alignItems:'center' }}>
                  <button onClick={() => goToPage(safePage-1)} disabled={safePage===1}
                    style={{ padding:'0.4rem 0.75rem', borderRadius:7, border:'1.5px solid #E2E8F0', background:'#fff', fontSize:'0.8rem', fontWeight:700, color:safePage===1?'#CBD5E1':'#1A2C4E', cursor:safePage===1?'default':'pointer' }}>
                    ‹ Prev
                  </button>
                  {Array.from({length:totalPages},(_,i)=>i+1)
                    .filter(p => p===1 || p===totalPages || Math.abs(p-safePage)<=1)
                    .reduce<(number|'...')[]>((acc,p,i,arr) => {
                      if (i>0 && (p as number)-(arr[i-1] as number)>1) acc.push('...')
                      acc.push(p); return acc
                    }, [])
                    .map((p, idx) => p==='...'
                      ? <span key={`e${idx}`} style={{padding:'0.4rem 0.3rem',fontSize:'0.8rem',color:'#94A3B8'}}>…</span>
                      : <button key={p} onClick={() => goToPage(p as number)}
                          style={{padding:'0.4rem 0.65rem',borderRadius:7,border:'1.5px solid',borderColor:p===safePage?'#1A2C4E':'#E2E8F0',background:p===safePage?'#1A2C4E':'#fff',color:p===safePage?'#fff':'#475569',fontSize:'0.8rem',fontWeight:700,cursor:'pointer',minWidth:34}}>
                          {p}
                        </button>
                    )}
                  <button onClick={() => goToPage(safePage+1)} disabled={safePage===totalPages}
                    style={{padding:'0.4rem 0.75rem',borderRadius:7,border:'1.5px solid #E2E8F0',background:'#fff',fontSize:'0.8rem',fontWeight:700,color:safePage===totalPages?'#CBD5E1':'#1A2C4E',cursor:safePage===totalPages?'default':'pointer'}}>
                    Next ›
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Detail komponen yang dibayar (tombol mata) ─────────────────────── */}
      {detail && (
        <ModalDetailPembayaran
          key={detail.key}
          onTutup={() => setDetail(null)}
          detail={{
            siswa:        { nama: detail.siswa_nama, nis: detail.siswa_nis, kelas: detail.kelas_nama, warna: detail.kelas_warna, inisial: getInitials(detail.siswa_nama) },
            bulanTagihan: detail.label_bulan,
            urutan:       detail.effectiveStatus === 'menunggu_verifikasi' ? null : detail.label_urutan,
            tanggal:      detail.tanggal,
            metode:       detail.metode ? METODE_BADGE[detail.metode]?.label ?? detail.metode : null,
            nominal:      detail.nominal,
            bagian:       detail.bagian.flatMap(b => b.pembayaran_id ? [{
              pembayaranId: b.pembayaran_id,
              tagihanId:    b.tagihan_id,
              bulanTagihan: b.bulan_tagihan ?? '',
              nominal:      b.nominal,
              tagihanTotal: b.tagihan_total,
              alokasi:      b.alokasi,
            }] : []),
            menunggu:     detail.effectiveStatus === 'menunggu_verifikasi'
              ? { pilihan: detail.bagian[0].pilihan, totalDipilih: detail.cicilan?.totalDipilih ?? detail.nominal }
              : null,
          }}
        />
      )}

      {/* ── Pensil di baris gabungan: pilih bulan tagihan yang diubah ──────── */}
      {pilihEdit && (
        <div onClick={() => setPilihEdit(null)}
          style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(18,47,102,0.45)', backdropFilter:'blur(4px)', WebkitBackdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', padding:'1rem' }}>
          <div role="dialog" aria-modal="true" aria-labelledby="judul-pilih-edit" className="pg-muncul" onClick={e => e.stopPropagation()}
            style={{ position:'relative', background:'#fff', borderRadius:16, width:'100%', maxWidth:440, maxHeight:'90vh', overflowY:'auto', padding:'1.5rem', boxShadow:'0 24px 64px rgba(18,47,102,0.22)' }}>
            <button type="button" onClick={() => setPilihEdit(null)} aria-label="Tutup" autoFocus className="fp-tekan"
              style={{ position:'absolute', top:'1.25rem', right:'1.25rem', background:'#F1F5F9', border:'none', borderRadius:8, width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', color:'#64748B' }}>
              <X size={17} />
            </button>
            <div id="judul-pilih-edit" style={{ fontWeight:800, fontSize:'1rem', color:'#1A2C4E', paddingRight:'2.5rem' }}>
              Pilih pembayaran yang diubah
            </div>
            <div style={{ fontSize:'0.8rem', color:'#64748B', marginTop:4, marginBottom:'1rem', lineHeight:1.5 }}>
              {pilihEdit.siswa_nama} membayar beberapa bulan tagihan pada hari ini. Perubahan dan penghapusan dicatat per bulan tagihan.
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:'0.5rem' }}>
              {pilihEdit.bagian.filter(b => b.bisa_edit).map(b => {
                const komponen = bacaAlokasi(b.alokasi)?.map(a => a.nama_komponen).filter(Boolean) ?? []
                return (
                  <button key={b.key} type="button" onClick={() => bukaEdit(b)} className="fp-tekan"
                    style={{ display:'flex', alignItems:'center', gap:'0.75rem', width:'100%', textAlign:'left', background:'#fff', border:'1.5px solid #E2E8F0', borderRadius:10, padding:'0.7rem 0.9rem', cursor:'pointer', fontFamily:'inherit' }}>
                    <span style={{ flex:1, minWidth:0 }}>
                      <span style={{ display:'block', fontSize:'0.85rem', fontWeight:700, color:'#0F172A' }}>Tagihan {b.bulan_tagihan}</span>
                      <span style={{ display:'block', fontSize:'0.72rem', color:'#64748B', marginTop:2, overflowWrap:'anywhere' }}>
                        {komponen.length > 0 ? komponen.join(', ') : 'Seluruh tagihan'} · Pembayaran ke-{b.ke}
                      </span>
                    </span>
                    <span style={{ fontSize:'0.85rem', fontWeight:800, color:'#1A2C4E', whiteSpace:'nowrap' }}>{formatRp(b.nominal)}</span>
                    <Pencil size={14} color="#64748B" style={{ flexShrink:0 }} />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── Edit atau hapus (tombol pensil) ────────────────────────────────── */}
      {edit?.pembayaran_id && (
        <ModalEditPembayaran
          key={edit.key}
          pembayaranId={edit.pembayaran_id}
          siswa={{ nama: edit.siswa_nama, nis: edit.siswa_nis, kelas: edit.kelas_nama, warna: edit.kelas_warna, inisial: getInitials(edit.siswa_nama) }}
          onTutup={tutupEdit}
        />
      )}

      {kwitansiBuka && (
        <ModalKwitansi jenis="arsip" key={kwitansiBuka.id} kwitansi={kwitansiBuka} sekolahId={sekolahId}
          namaSekolah={namaSekolah} onTutup={() => setKwitansiBuka(null)} />
      )}

      {/* ── Modal Catat Pembayaran ─────────────────────────────────────────── */}
      {modal && (
        <div
          style={{ position:'fixed', inset:0, zIndex:200, background:'rgba(15,23,42,0.55)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', padding:'1rem' }}
          onClick={closeModal}
        >
          <div
            style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:460, boxShadow:'0 24px 60px rgba(0,0,0,0.22)', overflow:'hidden' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ background:'#1A2C4E', padding:'1.1rem 1.4rem', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
              <div>
                <div style={{ color:'#fff', fontWeight:800, fontSize:'1rem' }}>Catat Pembayaran</div>
                <div style={{ color:'rgba(255,255,255,0.55)', fontSize:'0.78rem', marginTop:1 }}>{modal.bulan_tagihan ?? ''}</div>
              </div>
              <button onClick={closeModal} style={{ background:'rgba(255,255,255,0.1)', border:'none', borderRadius:8, width:32, height:32, display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', color:'#fff' }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ padding:'1.4rem' }}>
              {savedOk ? (
                <div style={{ textAlign:'center', padding:'1.5rem 0' }}>
                  <div style={{ width:56, height:56, borderRadius:'50%', background:'#DCFCE7', display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 0.875rem' }}>
                    <CheckCircle2 size={28} color="#16A34A" />
                  </div>
                  <div style={{ fontWeight:800, fontSize:'1rem', color:'#0F172A' }}>Pembayaran Tercatat!</div>
                  <div style={{ color:'#64748B', fontSize:'0.83rem', marginTop:4 }}>Data tagihan telah diperbarui.</div>
                </div>
              ) : (
                <>
                  <div style={{ background:'#F8FAFC', borderRadius:10, padding:'0.75rem 1rem', marginBottom:'1rem', border:'1px solid #F1F5F9' }}>
                    <div style={{ fontWeight:800, fontSize:'0.95rem', color:'#0F172A' }}>{modal.siswa_nama}</div>
                    <div style={{ display:'flex', gap:'0.75rem', marginTop:3, flexWrap:'wrap' }}>
                      <span style={{ fontSize:'0.73rem', color:'#64748B', fontWeight:600 }}>Kelas: {modal.kelas_nama}</span>
                      {modal.siswa_nis && <span style={{ fontSize:'0.73rem', color:'#64748B', fontWeight:600 }}>NIS: {modal.siswa_nis}</span>}
                    </div>
                    <div style={{ display:'flex', gap:'1rem', marginTop:6, flexWrap:'wrap' }}>
                      <div style={{ fontSize:'0.78rem', color:'#475569', fontWeight:600 }}>
                        Total tagihan: <span style={{ color:'#1A2C4E', fontWeight:800 }}>{formatRp(modal.tagihan_total)}</span>
                      </div>
                      {modal.payment_count > 0 && (
                        <div style={{ fontSize:'0.78rem', color:'#475569', fontWeight:600 }}>
                          Sudah dibayar: <span style={{ color:'#16A34A', fontWeight:800 }}>{formatRp(modal.paid_total)}</span>
                        </div>
                      )}
                    </div>
                    {modal.payment_count > 0 && (
                      <div style={{ marginTop:4, fontSize:'0.75rem', color:'#D97706', fontWeight:700 }}>
                        Ini akan menjadi Pembayaran ke-{modal.payment_count + 1}
                      </div>
                    )}
                  </div>

                  <div style={{ display:'flex', gap:'0.5rem', marginBottom:'1rem' }}>
                    <button
                      onClick={() => setJumlahBayar(String(modal.tagihan_total - modal.paid_total))}
                      style={{ flex:1, padding:'0.5rem', borderRadius:8, border:`1.5px solid ${jumlahBayar===String(modal.tagihan_total-modal.paid_total)?'#1A2C4E':'#E2E8F0'}`, background:jumlahBayar===String(modal.tagihan_total-modal.paid_total)?'#EFF6FF':'#fff', color:jumlahBayar===String(modal.tagihan_total-modal.paid_total)?'#1A2C4E':'#64748B', fontWeight:700, fontSize:'0.8rem', cursor:'pointer' }}>
                      Lunas Sekarang
                    </button>
                    <button
                      onClick={() => setJumlahBayar('')}
                      style={{ flex:1, padding:'0.5rem', borderRadius:8, border:'1.5px solid #E2E8F0', background:'#fff', color:'#64748B', fontWeight:700, fontSize:'0.8rem', cursor:'pointer' }}>
                      Bayar Sebagian
                    </button>
                  </div>

                  <div style={{ marginBottom:'0.875rem' }}>
                    <label style={{ fontSize:'0.8rem', fontWeight:700, color:'#374151', display:'block', marginBottom:5 }}>Jumlah Bayar</label>
                    <div style={{ position:'relative' }}>
                      <span style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', fontSize:'0.85rem', color:'#64748B', fontWeight:700 }}>Rp</span>
                      <input type="text" value={rpInput(jumlahBayar)} onChange={e => setJumlahBayar(e.target.value.replace(/\D/g,''))}
                        placeholder="0"
                        style={{ width:'100%', paddingLeft:36, paddingRight:10, paddingTop:'0.6rem', paddingBottom:'0.6rem', border:'1.5px solid #E2E8F0', borderRadius:8, fontSize:'0.9rem', fontWeight:700, boxSizing:'border-box', outline:'none', background:'#F8FAFC' }} />
                    </div>
                  </div>

                  <div style={{ marginBottom:'0.875rem' }}>
                    <label style={{ fontSize:'0.8rem', fontWeight:700, color:'#374151', display:'block', marginBottom:5 }}>Tanggal Pembayaran</label>
                    <input type="date" value={tanggalBayar} onChange={e => setTanggalBayar(e.target.value)}
                      style={{ width:'100%', padding:'0.6rem 0.75rem', border:'1.5px solid #E2E8F0', borderRadius:8, fontSize:'0.85rem', boxSizing:'border-box', outline:'none', background:'#F8FAFC' }} />
                  </div>

                  <div style={{ marginBottom:'0.875rem' }}>
                    <label style={{ fontSize:'0.8rem', fontWeight:700, color:'#374151', display:'block', marginBottom:5 }}>Metode Pembayaran</label>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:'0.4rem' }}>
                      {METODE_OPTIONS.map(m => {
                        const Icon = m.icon; const active = metodeBayar === m.value
                        return (
                          <button key={m.value} onClick={() => setMetodeBayar(m.value)}
                            style={{ padding:'0.5rem 0.3rem', borderRadius:8, border:`1.5px solid ${active?'#1A2C4E':'#E2E8F0'}`, background:active?'#EFF6FF':'#fff', color:active?'#1A2C4E':'#64748B', fontWeight:700, fontSize:'0.67rem', cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
                            <Icon size={14} />
                            {m.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div style={{ marginBottom:'1rem' }}>
                    <label style={{ fontSize:'0.8rem', fontWeight:700, color:'#374151', display:'block', marginBottom:5 }}>
                      Keterangan <span style={{ color:'#94A3B8', fontWeight:500 }}>(opsional)</span>
                    </label>
                    <textarea value={keterangan} onChange={e => setKeterangan(e.target.value)} placeholder="Catatan tambahan..." rows={2}
                      style={{ width:'100%', padding:'0.6rem 0.75rem', border:'1.5px solid #E2E8F0', borderRadius:8, fontSize:'0.85rem', resize:'vertical', boxSizing:'border-box', outline:'none', fontFamily:'inherit', background:'#F8FAFC' }} />
                  </div>

                  {saveError && (
                    <div style={{ background:'#FEE2E2', color:'#DC2626', borderRadius:8, padding:'0.6rem 0.8rem', fontSize:'0.8rem', fontWeight:600, marginBottom:'0.875rem' }}>
                      {saveError}
                    </div>
                  )}

                  <button onClick={handleSimpan} disabled={saving}
                    style={{ width:'100%', background:saving?'#94A3B8':'linear-gradient(135deg,#1A2C4E,#243D6A)', color:'#fff', border:'none', borderRadius:10, padding:'0.8rem', fontSize:'0.9rem', fontWeight:800, cursor:saving?'not-allowed':'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
                    {saving ? 'Menyimpan...' : <><CreditCard size={16} /> Simpan Pembayaran</>}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
