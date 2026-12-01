'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Frown, Info, Lock, Plus, Search, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { kunciKomponen } from '@/lib/kasKomponen'
import { Blok, BlokTeks } from '@/components/skeleton/Blok'
import {
  labelBulan, NOMINAL_MAKS,
  type BulanTunggakanAwal, type DataTunggakanAwal, type HasilSimpanTunggakanAwal, type IsianBulanLama,
  type IsianBulanTunggakan, type SimpanTunggakanAwal, type TahunAjaranLama,
} from '@/lib/tunggakanAwal'

// Modal "Input Tunggakan" di Tagihan Aktif: bendahara memilih siswa, mencentang bulan-bulan
// sebelum sekolah memakai SiKu yang belum dibayar, dan mengisi sisanya per komponen.
// Aturan dan penyimpanannya di /api/tagihan/tunggakan-awal (lihat lib/tunggakanAwal).
//
// Sesudah siswa dipilih, bendahara ditanya apakah ada tunggakan dari tahun ajaran
// sebelumnya (keputusan user 29 Nov 2026). Tidak: hanya bulan tahun ajaran aktif. Ya:
// ditambah bagian tahun ajaran sebelumnya — tahun ajaran, bulan, dan nominalnya diisi
// sendiri. Kedua bagian dikirim terpisah dan hanya kalau berubah, supaya
// menyimpan yang satu tidak pernah menghapus yang lain.
//
// Tiap tahun ajaran sebelumnya tampil sebagai bagian sendiri, ditambah lewat tombol
// "+ Tambah tahun ajaran" (keputusan user 29 Nov 2026): dipilih dari daftar, satu yang
// terbuka, dan × hanya untuk tahun ajaran tanpa data tersimpan. Data tersimpan hanya
// terhapus lewat pilihan bulannya satu per satu.
//
// Di tiap tahun ajaran, "Nominal per bulan" komponen rutin diisi SEKALI lalu dipakai bulan
// baru yang dipilih di petak 12 bulan (keputusan user 29 Nov 2026 — mengisi satu per satu
// melelahkan). Bulan tersimpan, terkunci, atau yang nominal rutinnya diatur sendiri tidak
// pernah ikut berubah: sisa utangnya bisa berbeda. Pengecualian diisi lewat "Atur per bulan".
//
// Komponen per semester / sekali bayar (uang masuk, study tour) punya bagian sendiri, "Bukan
// bulanan", yang selalu terlihat (masukan bendahara, keputusan user 1 Des 2026 — dulu hanya
// di dalam "Atur per bulan" dan tidak ditemukan): nominalnya diisi sekali dan dicatat di
// satu bulan yang bisa dipilih. Bulan itu TIDAK ikut terpilih di petak bulan, jadi SPP-nya
// tidak ikut tertagih (`tanpaRutin`).

export interface SiswaTunggakan {
  id:          string
  nama:        string
  nis:         string | null
  kelas_nama:  string | null
}

type IsianBulan = { dipilih: boolean; nominal: Record<string, string> }
type Isian      = Record<string, IsianBulan>
type Balasan<T> = { data: T | null; error: string | null }

const NAVY       = '#1A2C4E'
const ABU_PANEL  = '#E7E9EC'
const GARIS      = '#C5CAD1'
const TEKS_REDUP = '#8A94A6'
/** Warna avatar siswa di modal ini, sama dengan mockup */
const WARNA_AVATAR = '#B7791F'
const WARNA_KOMPONEN = '#94A3B8'
const WARNA_KHUSUS    = '#EA8A2E'
const WARNA_TERSIMPAN = '#3DAE6B'

/** "Sebelumnya", bukan "lebih dari 1 tahun": siswa yang hanya menunggak Mei–Juni lalu juga termasuk */
const TANYA_LAMA = 'Apakah siswa ini punya tunggakan dari tahun ajaran sebelumnya?'

// ── Animasi ───────────────────────────────────────────────────────────────────
// Hanya opacity, transform, tinggi satu pembungkus, dan baris grid rincian — sifat yang
// murah dihitung ulang, supaya geraknya tidak patah-patah. Satu kurva untuk semuanya:
// cepat di awal, mendarat pelan.
const KURVA         = 'cubic-bezier(0.22, 1, 0.36, 1)'
const DURASI_TINGGI = 340
const DURASI_LIPAT  = 320

const CSS_ANIMASI = `
@keyframes tg-masuk  { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
@keyframes tg-muncul { from { opacity: 0; transform: scale(0.97) } to { opacity: 1; transform: none } }
@keyframes tg-latar  { from { opacity: 0 } to { opacity: 1 } }
.tg-masuk  { animation: tg-masuk 300ms ${KURVA} both }
.tg-muncul { animation: tg-muncul 280ms ${KURVA} both }
.tg-latar  { animation: tg-latar 200ms ease-out both }
.tg-baris-siswa { transition: background-color 160ms ease }
.tg-baris-siswa:hover { background-color: #DDE0E4 !important }
@media (prefers-reduced-motion: reduce) {
  .tg-masuk, .tg-muncul, .tg-latar { animation: none }
  .tg-gerak, .tg-gerak * { transition: none !important }
}
`

const kunciBulan = (b: { bulan: number; tahun: number }): string => `${b.tahun}-${b.bulan}`
const formatRp   = (n: number): string => 'Rp ' + n.toLocaleString('id-ID')
/** Isian nominal (angka saja) sebagai bilangan; kosong = 0 */
const nilai      = (s: string | undefined): number => !s ? 0 : Number(s)
const bisaDiubah = (b: BulanTunggakanAwal): boolean => b.keadaan !== 'sistem' && !b.terkunci

const inisial = (nama: string): string => {
  const kata = nama.trim().split(' ').filter(Boolean)
  return (kata.length >= 2 ? kata[0][0] + kata[1][0] : nama.slice(0, 2)).toUpperCase()
}

function isianAwal(data: DataTunggakanAwal): Isian {
  const isian: Isian = {}
  for (const b of data.bulan) {
    if (b.keadaan === 'sistem') continue
    const manual = b.keadaan === 'manual'
    isian[kunciBulan(b)] = {
      dipilih: manual,
      // Komponen rutin terisi dari paket kelas. Per semester / sekali bayar mulai dari 0 —
      // hanya boleh ditagih di satu bulan, jadi bendahara sendiri yang mengisinya.
      nominal: Object.fromEntries(b.komponen.map(k => [k.komponen_id,
        String(manual ? (k.tersimpan ? k.nominal : 0) : k.jenis === 'rutin_bulanan' ? k.nominal : 0)])),
    }
  }
  return isian
}

/** Tahun ajaran sebelumnya: yang tersimpan saja yang terisi, selebihnya kosong */
function isianAwalLama(data: DataTunggakanAwal): Isian {
  const isian: Isian = {}
  for (const b of data.tahunLama.flatMap(t => t.bulan)) {
    if (b.keadaan === 'sistem') continue
    isian[kunciBulan(b)] = {
      dipilih: b.keadaan === 'manual',
      nominal: Object.fromEntries(b.komponen.map(k => [k.komponen_id, k.tersimpan ? String(k.nominal) : ''])),
    }
  }
  return isian
}

/** Isian satu bulan: komponen bernominal yang bisa diubah */
const isiKiriman = (b: BulanTunggakanAwal, isi: IsianBulan): IsianBulanTunggakan => ({
  bulan: b.bulan, tahun: b.tahun,
  komponen: b.komponen
    .filter(k => !k.tetap)
    .map(k => ({ komponen_id: k.komponen_id, nominal: nilai(isi.nominal[k.komponen_id]) }))
    .filter(k => k.nominal > 0),
})

/** Tahun ajaran aktif: semua bulan tercentang yang masih bisa diubah */
const susunKiriman = (data: DataTunggakanAwal, isian: Isian): IsianBulanTunggakan[] => data.bulan
  .filter(b => bisaDiubah(b) && isian[kunciBulan(b)]?.dipilih)
  .map(b => isiKiriman(b, isian[kunciBulan(b)]))

/**
 * Tahun ajaran sebelumnya: hanya bulan yang berubah sejak dimuat. Bulan tersimpan yang
 * pilihannya dilepas dikirim sebagai `hapus`; bulan yang tidak dikirim tidak disentuh server.
 */
function susunKirimanLama(data: DataTunggakanAwal, isian: Isian, awal: Isian): IsianBulanLama[] {
  return data.tahunLama.flatMap(t => t.bulan).flatMap((b): IsianBulanLama[] => {
    const isi = isian[kunciBulan(b)], dulu = awal[kunciBulan(b)]
    if (!bisaDiubah(b) || !isi || !dulu) return []
    if (!isi.dipilih) return b.keadaan === 'manual' ? [{ bulan: b.bulan, tahun: b.tahun, aksi: 'hapus', komponen: [] }] : []
    const kiriman = isiKiriman(b, isi)
    if (dulu.dipilih && JSON.stringify(kiriman) === JSON.stringify(isiKiriman(b, dulu))) return []
    return [{ ...kiriman, aksi: 'simpan' }]
  })
}

/**
 * Komponen per semester / sekali bayar hanya boleh diisi di satu bulan dalam cakupannya.
 * Pesan untuk yang pertama melanggar, selain itu null.
 */
function pesanCakupanGanda(isi: { b: BulanTunggakanAwal; komponenIds: string[] }[]): string | null {
  const dipakai = new Map<string, { nama: string; jenis: string; bulan: string[] }>()
  for (const { b, komponenIds } of isi) {
    for (const id of komponenIds) {
      const info = b.komponen.find(c => c.komponen_id === id)
      if (!info?.kunciCakupan) continue
      const catatan = dipakai.get(info.kunciCakupan) ?? { nama: info.nama, jenis: info.jenis, bulan: [] }
      catatan.bulan.push(labelBulan(b))
      dipakai.set(info.kunciCakupan, catatan)
    }
  }
  for (const c of dipakai.values()) {
    if (c.bulan.length > 1) {
      const cakupan = c.jenis === 'per_semester' ? 'semester' : 'tahun ajaran'
      return `${c.nama} hanya ditagih sekali per ${cakupan}. Isi di satu bulan saja (sekarang di ${c.bulan.join(' dan ')}).`
    }
  }
  return null
}

/** Nominal salah atau bulan tanpa nominal sama sekali */
function pesanNominal(k: IsianBulanTunggakan, adaTetap = false): string | null {
  if (k.komponen.some(x => !Number.isInteger(x.nominal) || x.nominal > NOMINAL_MAKS)) {
    return `Nominal di ${labelBulan(k)} paling banyak ${formatRp(NOMINAL_MAKS)}.`
  }
  if (k.komponen.length === 0 && !adaTetap) return `Isi nominal tunggakan ${labelBulan(k)}, atau batalkan pilihan bulannya.`
  return null
}

/** Ada tunggakan tersimpan di tahun ajaran itu, terkunci atau tidak */
const adaTersimpan = (t: TahunAjaranLama): boolean => t.bulan.some(b => b.keadaan === 'manual')

type Komponen = BulanTunggakanAwal['komponen'][number]

/** Ikut "Nominal per bulan": bukan per semester / sekali bayar, yang hanya boleh di satu bulan */
const adalahRutin = (k: Komponen): boolean => !k.tetap && !k.kunciCakupan

/** Bulan itu berisi komponen per semester / sekali bayar */
const adaLain = (b: BulanTunggakanAwal, nominal: Record<string, string>): boolean =>
  b.komponen.some(k => !k.tetap && !adalahRutin(k) && nilai(nominal[k.komponen_id]) > 0)

const komponenCakupan = (b: BulanTunggakanAwal, cakupan: string): Komponen | undefined =>
  b.komponen.find(k => !k.tetap && k.kunciCakupan === cakupan)

/** Satu isian "Bukan bulanan": komponen per semester (satu per semester) atau sekali bayar */
interface BarisLain {
  cakupan: string
  nama:    string
  jenis:   string
  warna:   string | null
  /** Bulan-bulan cakupannya, terlama dulu */
  bulan:   BulanTunggakanAwal[]
}

function susunBarisLain(tampil: BulanTunggakanAwal[]): BarisLain[] {
  const perCakupan = new Map<string, BarisLain>()
  for (const b of tampil) {
    for (const k of b.komponen) {
      if (k.tetap || !k.kunciCakupan) continue
      const ada = perCakupan.get(k.kunciCakupan)
      if (!ada) perCakupan.set(k.kunciCakupan, { cakupan: k.kunciCakupan, nama: k.nama, jenis: k.jenis, warna: k.warna, bulan: [b] })
      else if (ada.bulan[ada.bulan.length - 1] !== b) ada.bulan.push(b)
    }
  }
  // Kedua semester komponen yang sama berurutan
  const urutan = [...new Set([...perCakupan.values()].map(x => kunciKomponen(x.nama)))]
  return [...perCakupan.values()].sort((a, b) => urutan.indexOf(kunciKomponen(a.nama)) - urutan.indexOf(kunciKomponen(b.nama)))
}

/** Bulan tempat nominalnya tercatat sekarang; selain itu pilihan terakhir, atau bulan pertama yang bisa diisi */
function bulanBaris(baris: BarisLain, isian: Isian, pilihan: string | undefined): BulanTunggakanAwal | null {
  const terisi = baris.bulan.find(b => {
    const isi = isian[kunciBulan(b)]
    const k   = komponenCakupan(b, baris.cakupan)
    return !!k && !!isi?.dipilih && nilai(isi.nominal[k.komponen_id]) > 0
  })
  if (terisi) return terisi
  // Bulan tersimpan yang akan dihapus dilewati: mengisinya membatalkan penghapusannya
  const bisa = baris.bulan.filter(b => bisaDiubah(b) && (b.keadaan === 'kosong' || isian[kunciBulan(b)]?.dipilih))
  return bisa.find(b => kunciBulan(b) === pilihan) ?? bisa[0] ?? null
}

/** Isian angka saja tanpa nol di depan; kosong tetap kosong */
const bersihkanAngka = (ketikan: string): string => {
  const angka = ketikan.replace(/\D/g, '').slice(0, 10)
  return angka ? String(Number(angka)) : ''
}

/** Nominal per bulan satu tahun ajaran: kunciKomponen → angka. Dicocokkan lewat nama, bukan id. */
type NominalUmum = Record<string, string>

/** Nominal rutin bulan itu mengikuti nominal per bulan; dikosongkan selagi bulannya tidak dipilih */
const terapkanUmum = (b: BulanTunggakanAwal, isi: IsianBulan, umum: NominalUmum): IsianBulan => ({
  ...isi,
  nominal: {
    ...isi.nominal,
    ...Object.fromEntries(b.komponen.filter(adalahRutin)
      .map(k => [k.komponen_id, isi.dipilih ? umum[kunciKomponen(k.nama)] ?? '' : ''])),
  },
})

/** Bulan yang bisa dipilih atau dilepas */
const bisaDipilih = (b: BulanTunggakanAwal): boolean => bisaDiubah(b) && b.komponen.length > 0

/** Nominal tiap komponen bulan itu: isian untuk bulan yang bisa diubah, yang tersimpan untuk yang terkunci */
const nominalBulan = (b: BulanTunggakanAwal, isi: IsianBulan | undefined) =>
  b.komponen.map(k => ({ k, nominal: isi ? nilai(isi.nominal[k.komponen_id]) : k.tersimpan ? k.nominal : 0 }))

const totalBulan = (b: BulanTunggakanAwal, isi: IsianBulan | undefined): number =>
  nominalBulan(b, isi).reduce((s, x) => s + (Number.isFinite(x.nominal) ? x.nominal : 0), 0)

async function tokenSesi(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token ?? ''
}

/** Bulan-bulan yang bisa diisi untuk satu siswa, dari server */
async function ambilData(siswaId: string): Promise<Balasan<DataTunggakanAwal>> {
  const res  = await fetch(`/api/tagihan/tunggakan-awal?siswa_id=${encodeURIComponent(siswaId)}`, {
    headers: { Authorization: `Bearer ${await tokenSesi()}` },
  }).catch(() => null)
  const json = res ? await res.json().catch(() => null) as Balasan<DataTunggakanAwal> | null : null
  if (!res?.ok || !json?.data) return { data: null, error: json?.error ?? null }
  return { data: json.data, error: null }
}

export function ModalTunggakanAwal({ tahunAjaran, daftarSiswa, onTutup, onTersimpan }: {
  tahunAjaran: string
  /** Siswa aktif yang bisa dipilih — dari tabel Tagihan Aktif */
  daftarSiswa: SiswaTunggakan[]
  onTutup:     () => void
  /** Dipanggil sesudah ada yang tertulis — halaman memuat ulang tabelnya */
  onTersimpan: () => void
}) {
  const [query,     setQuery]     = useState('')
  const [siswa,     setSiswa]     = useState<SiswaTunggakan | null>(null)
  const [muat,      setMuat]      = useState<'memuat' | 'siap' | 'gagal'>('memuat')
  const [galatMuat, setGalatMuat] = useState('')
  const [data,      setData]      = useState<DataTunggakanAwal | null>(null)
  const [isian,     setIsian]     = useState<Isian>({})
  // Bulan yang rinciannya sedang dibuka
  const [terbuka,   setTerbuka]   = useState<Set<string>>(new Set())
  // Kiriman saat dimuat — tombol Simpan aktif hanya kalau ada yang berubah
  const [kirimanAwal, setKirimanAwal] = useState('')
  // Punya tunggakan dari tahun ajaran sebelumnya? null = belum dijawab
  const [jawaban,   setJawaban]   = useState<'ya' | 'tidak' | null>(null)
  const [isianLama, setIsianLama] = useState<Isian>({})
  // Isian tahun ajaran sebelumnya saat dimuat — hanya bulan yang berbeda darinya yang dikirim
  const [lamaAwal,  setLamaAwal]  = useState<Isian>({})
  // Nama tahun ajaran sebelumnya yang ditampilkan. Sengaja dipilih sendiri, bukan terisi
  // otomatis: salah tahun ajaran berarti salah periode tagihan, dan tunggakan bisa berselang.
  const [tahunTampil, setTahunTampil] = useState<string[]>([])
  // Satu bagian yang sedang terbuka; '' = semua tertutup
  const [tahunBuka,   setTahunBuka]   = useState('')
  // Daftar pilihan sedang tampil menggantikan tombol +
  const [menambah,    setMenambah]    = useState(false)
  // Tahun ajaran yang × -nya menunggu konfirmasi karena isiannya belum disimpan
  const [akanDilepas, setAkanDilepas] = useState('')
  // Nominal per bulan tiap tahun ajaran sebelumnya (nama → nominal)
  const [umum,        setUmum]        = useState<Record<string, NominalUmum>>({})
  // Bulan baru yang nominal RUTINNYA diubah sendiri: tidak lagi mengikuti nominal per bulan.
  // Mengisi komponen per semester / sekali bayar tidak termasuk — kalau termasuk, SPP yang
  // diisi belakangan diam-diam tidak masuk ke bulan itu.
  const [sendiri,     setSendiri]     = useState<Set<string>>(new Set())
  // Bulan baru yang hanya berisi komponen "Bukan bulanan": tidak terpilih di petak bulan dan
  // tidak mengikuti nominal per bulan
  const [tanpaRutin,  setTanpaRutin]  = useState<Set<string>>(new Set())
  // Bulan yang dipilih untuk isian "Bukan bulanan" yang nominalnya masih kosong (cakupan → kunciBulan)
  const [bulanLain,   setBulanLain]   = useState<Record<string, string>>({})
  // Nama tahun ajaran yang "Atur per bulan"-nya terbuka
  const [aturBuka,    setAturBuka]    = useState<Set<string>>(new Set())
  const [menyimpan, setMenyimpan] = useState(false)
  const [galat,     setGalat]     = useState('')
  const [sukses,    setSukses]    = useState('')
  // Hasil muat untuk siswa sebelumnya yang datang belakangan tidak boleh menimpa pilihan sekarang
  const urutanRef = useRef(0)

  // ── Pilih siswa ────────────────────────────────────────────────────────────

  // Daftar baru muncul setelah bendahara mengetik nama atau NIS
  const kata  = query.trim().toLowerCase()
  const hasil = kata
    ? daftarSiswa.filter(s => s.nama.toLowerCase().includes(kata) || (s.nis ?? '').toLowerCase().includes(kata))
    : []

  const muatData = async (siswaId: string) => {
    const urutan = ++urutanRef.current
    const hasilMuat = await ambilData(siswaId)
    if (urutan !== urutanRef.current) return
    if (!hasilMuat.data) {
      setGalatMuat(hasilMuat.error ?? 'Data tunggakan siswa ini gagal dimuat. Periksa koneksi lalu coba lagi.')
      setMuat('gagal')
      return
    }
    const awal     = isianAwal(hasilMuat.data)
    const awalLama = isianAwalLama(hasilMuat.data)
    // Siswa yang sudah punya isian tahun ajaran sebelumnya langsung "Ya" dan SEMUA tahun
    // ajaran yang berisi tampil, yang terbaru terbuka — kalau tidak, ada yang terlewat
    // diperiksa. Muat ulang sesudah galat mempertahankan yang sudah ditambahkan.
    const berisi   = hasilMuat.data.tahunLama.filter(adaTersimpan).map(t => t.nama)
    setData(hasilMuat.data)
    setIsian(awal)
    setIsianLama(awalLama)
    setLamaAwal(awalLama)
    setAkanDilepas('')
    setUmum({})
    setSendiri(new Set())
    setTanpaRutin(new Set())
    setBulanLain({})
    if (berisi.length > 0) {
      setJawaban('ya')
      setTahunTampil(prev => [...new Set([...prev, ...berisi])])
      setTahunBuka(prev => prev || berisi[0])
    }
    setTerbuka(new Set())
    setKirimanAwal(JSON.stringify(susunKiriman(hasilMuat.data, awal)))
    setMuat('siap')
  }

  const kosongkanLama = () => {
    setJawaban(null)
    setTahunTampil([])
    setTahunBuka('')
    setMenambah(false)
    setAkanDilepas('')
    setIsianLama({})
    setLamaAwal({})
    setUmum({})
    setSendiri(new Set())
    setTanpaRutin(new Set())
    setBulanLain({})
    setAturBuka(new Set())
  }

  const pilihSiswa = (s: SiswaTunggakan) => {
    setSiswa(s)
    setData(null)
    setIsian({})
    kosongkanLama()
    setGalat('')
    setSukses('')
    setMuat('memuat')
    void muatData(s.id)
  }

  const lepasSiswa = () => {
    urutanRef.current++
    setSiswa(null)
    setData(null)
    setIsian({})
    kosongkanLama()
    setGalat('')
  }

  // ── Isian ──────────────────────────────────────────────────────────────────

  const jawab = (j: 'ya' | 'tidak') => {
    setJawaban(j)
    setGalat('')
    setSukses('')
  }

  // Kedua bagian memakai kartu yang sama dengan isiannya masing-masing.
  // Di tahun ajaran aktif, mencentang tidak membuka rincian — rincian hanya dibuka lewat tombol Rincian.
  const ubahBulan = (ubahIsian: typeof setIsian) => (b: BulanTunggakanAwal, dipilih: boolean) => {
    const kunci = kunciBulan(b)
    ubahIsian(prev => ({ ...prev, [kunci]: { ...prev[kunci], dipilih } }))
    setGalat('')
    setSukses('')
  }

  const ubahNominal = (ubahIsian: typeof setIsian) => (b: BulanTunggakanAwal, komponenId: string, ketikan: string) => {
    const kunci = kunciBulan(b)
    // Mengisi nominal berarti bulan itu memang menunggak — ikut tercentang
    ubahIsian(prev => ({
      ...prev,
      [kunci]: { dipilih: true, nominal: { ...prev[kunci].nominal, [komponenId]: bersihkanAngka(ketikan) } },
    }))
    setGalat('')
    setSukses('')
  }

  const bersihkanPesan = () => {
    setGalat('')
    setSukses('')
    setAkanDilepas('')
  }

  const tambahTahun = (nama: string) => {
    if (!nama) return
    const urutan = urutanRef.current
    setTahunTampil(prev => prev.includes(nama) ? prev : [...prev, nama])
    setMenambah(false)
    bersihkanPesan()
    // Bagiannya tampil tertutup dulu, baru dibuka, supaya tingginya mengalir
    requestAnimationFrame(() => { if (urutan === urutanRef.current) setTahunBuka(nama) })
  }

  const bukaTutupTahun = (nama: string) => {
    setTahunBuka(prev => prev === nama ? '' : nama)
    setAkanDilepas('')
  }

  const adaUmum = (nama: string): boolean => Object.values(umum[nama] ?? {}).some(n => nilai(n) > 0)

  /** Isian tahun ajaran itu berbeda dari saat dimuat, termasuk nominal yang belum dipakai bulan mana pun */
  const adaIsianBaru = (t: TahunAjaranLama): boolean =>
    adaUmum(t.nama) || t.bulan.some(b => JSON.stringify(isianLama[kunciBulan(b)]) !== JSON.stringify(lamaAwal[kunciBulan(b)]))

  /** Keluarkan tahun ajaran dari daftar dan buang isiannya. Yang punya data tersimpan tidak bisa. */
  const lepasTahun = (t: TahunAjaranLama) => {
    if (adaTersimpan(t)) return
    const urutan = urutanRef.current
    bersihkanPesan()
    setIsianLama(prev => ({ ...prev, ...Object.fromEntries(t.bulan.flatMap(b => {
      const dulu = lamaAwal[kunciBulan(b)]
      return dulu ? [[kunciBulan(b), dulu]] : []
    })) }))
    setUmum(prev => ({ ...prev, [t.nama]: {} }))
    setSendiri(prev => new Set([...prev].filter(k => !t.bulan.some(b => kunciBulan(b) === k))))
    setTanpaRutin(prev => new Set([...prev].filter(k => !t.bulan.some(b => kunciBulan(b) === k))))
    setAturBuka(prev => new Set([...prev].filter(n => n !== t.nama)))
    const keluarkan = () => {
      if (urutan !== urutanRef.current) return
      setTahunTampil(prev => prev.filter(n => n !== t.nama))
      setTahunBuka(prev => prev === t.nama ? '' : prev)
    }
    if (tahunBuka !== t.nama) { keluarkan(); return }
    // Yang sedang terbuka dilipat dulu supaya modalnya tidak melompat
    setTahunBuka('')
    setTimeout(keluarkan, DURASI_LIPAT)
  }

  /** Bulan baru yang nominal rutinnya mengikuti nominal per bulan */
  const mengikuti = (b: BulanTunggakanAwal): boolean =>
    b.keadaan === 'kosong' && !sendiri.has(kunciBulan(b)) && !tanpaRutin.has(kunciBulan(b))

  /**
   * Pilih atau lepas bulan lewat petak bulan; yang mengikuti langsung terisi. Melepas bulan
   * baru yang juga berisi komponen "Bukan bulanan" hanya melepas bagian bulanannya — uang
   * masuk yang sudah diisi tidak boleh hilang karena SPP bulan itu batal ditagih.
   */
  const pilihBulanLama = (t: TahunAjaranLama, daftar: BulanTunggakanAwal[], dipilih: boolean) => {
    const baru        = { ...isianLama }
    const tanpa       = new Set(tanpaRutin)
    const sendiriBaru = new Set(sendiri)
    for (const b of daftar) {
      const kunci = kunciBulan(b)
      const isi   = { ...isianLama[kunci], dipilih }
      if (b.keadaan === 'kosong' && !dipilih && adaLain(b, isi.nominal)) {
        baru[kunci] = { ...terapkanUmum(b, isi, {}), dipilih: true }
        tanpa.add(kunci)
        sendiriBaru.delete(kunci)
        continue
      }
      tanpa.delete(kunci)
      baru[kunci] = b.keadaan === 'kosong' && !sendiriBaru.has(kunci) ? terapkanUmum(b, isi, umum[t.nama] ?? {}) : isi
    }
    setIsianLama(baru)
    setTanpaRutin(tanpa)
    setSendiri(sendiriBaru)
    bersihkanPesan()
  }

  /** Tulis nominal "Bukan bulanan"; bulan baru yang belum dipilih ikut tersimpan tanpa bagian bulanannya */
  const tulisLain = (perubahan: { b: BulanTunggakanAwal; cakupan: string; nominal: string }[]) => {
    const baru        = { ...isianLama }
    const tanpa       = new Set(tanpaRutin)
    const sendiriBaru = new Set(sendiri)
    for (const { b, cakupan, nominal } of perubahan) {
      const kunci = kunciBulan(b)
      const isi   = baru[kunci]
      const k     = komponenCakupan(b, cakupan)
      if (!isi || !k) continue
      let hasilIsi: IsianBulan = { ...isi, nominal: { ...isi.nominal, [k.komponen_id]: nominal } }
      if (nilai(nominal) > 0) {
        if (!isi.dipilih && b.keadaan === 'kosong') {
          hasilIsi = terapkanUmum(b, hasilIsi, {})
          tanpa.add(kunci)
          sendiriBaru.delete(kunci)
        }
        hasilIsi = { ...hasilIsi, dipilih: true }
      } else if (tanpa.has(kunci) && !adaLain(b, hasilIsi.nominal)) {
        hasilIsi = { ...hasilIsi, dipilih: false }
        tanpa.delete(kunci)
      }
      baru[kunci] = hasilIsi
    }
    setIsianLama(baru)
    setTanpaRutin(tanpa)
    setSendiri(sendiriBaru)
    bersihkanPesan()
  }

  const ubahLain = (baris: BarisLain, b: BulanTunggakanAwal, ketikan: string) => {
    // Bulannya diingat, supaya tidak berpindah saat nominalnya dikosongkan lalu diketik ulang
    setBulanLain(prev => ({ ...prev, [baris.cakupan]: kunciBulan(b) }))
    tulisLain([{ b, cakupan: baris.cakupan, nominal: bersihkanAngka(ketikan) }])
  }

  const pindahLain = (baris: BarisLain, dari: BulanTunggakanAwal, kunciTujuan: string) => {
    const tujuan = baris.bulan.find(b => kunciBulan(b) === kunciTujuan)
    const k      = komponenCakupan(dari, baris.cakupan)
    if (!tujuan || !k || tujuan === dari) return
    setBulanLain(prev => ({ ...prev, [baris.cakupan]: kunciTujuan }))
    const isi     = isianLama[kunciBulan(dari)]
    const nominal = isi?.dipilih ? isi.nominal[k.komponen_id] ?? '' : ''
    if (nilai(nominal) > 0) {
      tulisLain([{ b: dari, cakupan: baris.cakupan, nominal: '' }, { b: tujuan, cakupan: baris.cakupan, nominal }])
    }
  }

  const pilihBulanAktif = (daftar: BulanTunggakanAwal[], dipilih: boolean) => {
    setIsian(prev => ({ ...prev, ...Object.fromEntries(daftar.map(b => [kunciBulan(b), { ...prev[kunciBulan(b)], dipilih }])) }))
    bersihkanPesan()
  }

  const ubahUmum = (t: TahunAjaranLama, nama: string, ketikan: string) => {
    const baru = { ...umum[t.nama], [kunciKomponen(nama)]: bersihkanAngka(ketikan) }
    setUmum(prev => ({ ...prev, [t.nama]: baru }))
    setIsianLama(prev => ({
      ...prev,
      ...Object.fromEntries(t.bulan.filter(mengikuti).map(b => [kunciBulan(b), terapkanUmum(b, prev[kunciBulan(b)], baru)])),
    }))
    bersihkanPesan()
  }

  const ubahNominalLama = (b: BulanTunggakanAwal, komponenId: string, ketikan: string) => {
    const k = b.komponen.find(x => x.komponen_id === komponenId)
    if (b.keadaan === 'kosong' && k && adalahRutin(k)) {
      setSendiri(prev => new Set(prev).add(kunciBulan(b)))
      setTanpaRutin(prev => new Set([...prev].filter(x => x !== kunciBulan(b))))
    }
    ubahNominal(setIsianLama)(b, komponenId, ketikan)
  }

  /** Bulan yang diatur sendiri kembali mengikuti nominal per bulan */
  const ikutiUmum = (t: TahunAjaranLama, b: BulanTunggakanAwal) => {
    const kunci = kunciBulan(b)
    setSendiri(prev => new Set([...prev].filter(k => k !== kunci)))
    setIsianLama(prev => ({ ...prev, [kunci]: terapkanUmum(b, prev[kunci], umum[t.nama] ?? {}) }))
    bersihkanPesan()
  }

  const ubahAtur = (nama: string, buka: boolean) => setAturBuka(prev => {
    const baru = new Set(prev)
    if (buka) baru.add(nama)
    else baru.delete(nama)
    return baru
  })

  const ubahTerbuka = (kunci: string) => setTerbuka(prev => {
    const baru = new Set(prev)
    if (baru.has(kunci)) baru.delete(kunci)
    else baru.add(kunci)
    return baru
  })

  // ── Simpan ─────────────────────────────────────────────────────────────────

  // Tanpa tahun ajaran sebelumnya yang bisa diisi, pertanyaannya tidak perlu diajukan
  const jawabanPasti = data && data.tahunLama.length === 0 ? 'tidak' : jawaban
  const denganLama   = jawabanPasti === 'ya'

  // Bulan yang hanya dipilih karena komponen "Bukan bulanan" dan nominalnya sudah dikosongkan
  // lewat "Atur per bulan" tidak dikirim. Kartunya dibiarkan terbuka selagi diketik ulang.
  const isianKirim: Isian = Object.fromEntries(Object.entries(isianLama).map(([kunci, isi]) => [
    kunci,
    tanpaRutin.has(kunci) && Object.values(isi.nominal).every(n => nilai(n) === 0) ? { ...isi, dipilih: false } : isi,
  ]))

  const semuaLama     = data ? data.tahunLama.flatMap(t => t.bulan) : []
  const kirimanBulan  = data ? susunKiriman(data, isian) : []
  const bulanBerubah  = !!data && JSON.stringify(kirimanBulan) !== kirimanAwal
  // Dihitung juga saat jawabannya "Tidak", untuk mengingatkan ada isian yang tidak ikut disimpan
  const perubahanLama = data ? susunKirimanLama(data, isianKirim, lamaAwal) : []
  const kirimanLama   = denganLama ? perubahanLama : []
  const berubah       = bulanBerubah || kirimanLama.length > 0

  const bulanDipilih = data ? data.bulan.filter(b => bisaDiubah(b) && isian[kunciBulan(b)]?.dipilih) : []
  const lamaDipilih  = denganLama ? semuaLama.filter(b => bisaDiubah(b) && isianKirim[kunciBulan(b)]?.dipilih) : []
  const totalDipilih = bulanDipilih.reduce((s, b) => s + totalBulan(b, isian[kunciBulan(b)]), 0)
    + lamaDipilih.reduce((s, b) => s + totalBulan(b, isianLama[kunciBulan(b)]), 0)
  const dilepas = (daftar: BulanTunggakanAwal[], i: Isian) =>
    daftar.filter(b => b.keadaan === 'manual' && bisaDiubah(b) && !i[kunciBulan(b)]?.dipilih)
  const akanDihapus  = data ? [...(denganLama ? dilepas(semuaLama, isianLama) : []), ...dilepas(data.bulan, isian)] : []
  const tersimpanLama = semuaLama.filter(b => b.keadaan === 'manual').length
  // Urutannya mengikuti data (terbaru dulu), bukan urutan ditambahkan
  const tahunDitampilkan = data ? data.tahunLama.filter(t => tahunTampil.includes(t.nama)) : []
  const tahunTersisa     = data ? data.tahunLama.filter(t => !tahunTampil.includes(t.nama)) : []
  // Bulan yang sudah ditagih SiKu tidak ditampilkan — cukup bulan yang bisa diisi tunggakan
  const bulanTampil  = data ? data.bulan.filter(b => b.keadaan !== 'sistem') : []
  const jumlahBulan  = bulanTampil.length

  /**
   * Pesan kalau isian belum bisa dikirim, selain itu null. Hanya bagian yang berubah yang
   * diperiksa. `tahun` = tahun ajaran sebelumnya tempat salahnya, supaya bisa dibuka;
   * `atur` = salahnya ada di "Atur per bulan".
   */
  const periksaIsian = (d: DataTunggakanAwal): { pesan: string; tahun?: string; atur?: boolean } | null => {
    // Nominal tanpa bulan tidak ikut terkirim — tanpa ini ia hilang diam-diam saat disimpan
    const tanpaBulan = denganLama ? tahunDitampilkan.find(t => adaUmum(t.nama)
      && !t.bulan.some(b => b.keadaan === 'kosong' && isianLama[kunciBulan(b)]?.dipilih && !tanpaRutin.has(kunciBulan(b)))) : undefined
    if (tanpaBulan) {
      return { pesan: `Pilih bulan yang menunggak di ${tanpaBulan.nama}, atau kosongkan nominal per bulannya.`, tahun: tanpaBulan.nama }
    }
    if (bulanBerubah) {
      for (const k of kirimanBulan) {
        const salah = pesanNominal(k)
        if (salah) return { pesan: salah }
      }
      const ganda = pesanCakupanGanda(kirimanBulan.flatMap(k => {
        const b = d.bulan.find(x => kunciBulan(x) === kunciBulan(k))
        return b ? [{ b, komponenIds: k.komponen.map(x => x.komponen_id) }] : []
      }))
      if (ganda) return { pesan: ganda }
    }
    // Per tahun ajaran: cakupan komponen tidak pernah melewati satu tahun ajaran
    for (const t of d.tahunLama) {
      const perBulan = new Map(t.bulan.map(b => [kunciBulan(b), b]))
      const kirim    = kirimanLama.filter(k => perBulan.has(kunciBulan(k)))
      if (kirim.length === 0) continue
      for (const k of kirim) {
        if (k.aksi === 'hapus') continue
        const b     = perBulan.get(kunciBulan(k))
        const salah = pesanNominal(k, b?.komponen.some(x => x.tetap))
        if (!salah) continue
        const ikut = !!b && mengikuti(b) && b.komponen.some(adalahRutin)
        return {
          pesan: ikut && k.komponen.length === 0
            ? `Isi nominal per bulan ${t.nama}, atau batalkan pilihan ${labelBulan(k)}.` : salah,
          tahun: t.nama, atur: !ikut,
        }
      }
      // Bulan tersimpan yang tidak berubah ikut dihitung: bentroknya bisa dengan bulan itu
      const ganda = pesanCakupanGanda(t.bulan
        .filter(b => isianKirim[kunciBulan(b)]?.dipilih)
        .map(b => ({ b, komponenIds: isiKiriman(b, isianKirim[kunciBulan(b)]).komponen.map(x => x.komponen_id) })))
      if (ganda) return { pesan: ganda, tahun: t.nama, atur: true }
    }
    return null
  }

  const simpan = async () => {
    if (!siswa) { setGalat('Pilih siswa dulu dari daftar di atas.'); return }
    if (!data || menyimpan || muat !== 'siap') return
    if (!jawabanPasti) { setGalat('Jawab dulu pertanyaan di atas: Ya atau Tidak.'); return }
    const salah = periksaIsian(data)
    if (salah) {
      setGalat(salah.pesan)
      // Yang salah bisa berada di bagian yang sedang tertutup
      if (salah.tahun) setTahunBuka(salah.tahun)
      if (salah.tahun && salah.atur) ubahAtur(salah.tahun, true)
      return
    }
    if (!berubah) {
      setGalat(bulanDipilih.length + lamaDipilih.length === 0 ? 'Pilih bulan yang belum dibayar dulu.' : 'Belum ada perubahan untuk disimpan.')
      return
    }
    // Bagian yang tidak berubah tidak dikirim, jadi server tidak menyentuhnya sama sekali
    const kiriman: SimpanTunggakanAwal = {
      siswa_id: data.siswa.id,
      ...(bulanBerubah           ? { bulan: kirimanBulan } : {}),
      ...(kirimanLama.length > 0 ? { lama: kirimanLama }   : {}),
    }

    setMenyimpan(true)
    setGalat('')
    const res  = await fetch('/api/tagihan/tunggakan-awal', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await tokenSesi()}` },
      body:    JSON.stringify(kiriman),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) as Balasan<HasilSimpanTunggakanAwal> | null : null
    setMenyimpan(false)

    if (!res?.ok || !json?.data) {
      setGalat(json?.error ?? 'Tunggakan gagal disimpan. Periksa koneksi lalu coba lagi.')
      // Galat server bisa terjadi sesudah sebagian bulan tertulis: tampilkan keadaan terbarunya.
      // Penolakan isian (4xx) tidak menulis apa pun, jadi isiannya dibiarkan untuk diperbaiki.
      if (!res || res.status >= 500) {
        onTersimpan()
        void muatData(data.siswa.id)
      }
      return
    }

    onTersimpan()
    // Kembali ke daftar siswa tanpa menutup modal — biasanya banyak siswa diisi sekaligus
    setSukses(`Tunggakan ${data.siswa.nama} tersimpan. Pilih siswa berikutnya, atau tutup.`)
    lepasSiswa()
  }

  // ── Tinggi modal yang mengalir ─────────────────────────────────────────────
  // Saat tampilan berganti (pilih siswa, kembali ke pencarian, data selesai dimuat, hasil
  // cari berubah) tinggi isi melompat. Tinggi lama dikunci dulu, lalu dialirkan ke tinggi
  // baru — hanya `height` di satu elemen, sementara isinya sendiri muncul memudar.
  // Perubahan di dalam satu tampilan (buka-tutup rincian, buka-tutup dan tambah tahun
  // ajaran) dianimasikan lipatannya sendiri — tidak boleh ikut ke `tampilan`, karena tinggi
  // yang diukur di tengah lipatan salah dan modalnya melompat.
  const tampilan = [
    siswa ? `siswa:${muat}:${jawabanPasti ?? '-'}` : `cari:${kata ? hasil.length : '-'}`,
    sukses ? 'sukses' : '', galat ? 'galat' : '',
  ].join('|')
  const luarRef   = useRef<HTMLDivElement>(null)
  const dalamRef  = useRef<HTMLDivElement>(null)
  const tinggiRef = useRef(0)
  const selesaiRef = useRef<((e: TransitionEvent) => void) | null>(null)

  // Tinggi terakhir yang terlihat, untuk titik awal animasi berikutnya
  useEffect(() => {
    const dalam = dalamRef.current
    if (!dalam) return
    const ro = new ResizeObserver(() => { if (!luarRef.current?.style.height) tinggiRef.current = dalam.offsetHeight })
    ro.observe(dalam)
    return () => ro.disconnect()
  }, [])

  useLayoutEffect(() => {
    const luar = luarRef.current, dalam = dalamRef.current
    if (!luar || !dalam) return
    const ke   = dalam.offsetHeight
    // Animasi sebelumnya yang belum selesai dilanjutkan dari posisinya sekarang
    const dari = luar.style.height ? luar.getBoundingClientRect().height : tinggiRef.current
    tinggiRef.current = ke
    if (!dari || Math.abs(dari - ke) < 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    if (selesaiRef.current) luar.removeEventListener('transitionend', selesaiRef.current)
    luar.style.transition = 'none'
    luar.style.overflow = 'hidden'
    luar.style.height = `${dari}px`
    void luar.offsetHeight // terapkan tinggi awal sebelum transisi dimulai
    luar.style.transition = `height ${DURASI_TINGGI}ms ${KURVA}`
    luar.style.height = `${ke}px`
    const selesai = (e: TransitionEvent) => {
      if (e.target !== luar || e.propertyName !== 'height') return
      luar.style.height = ''
      luar.style.transition = ''
      luar.style.overflow = ''
      luar.removeEventListener('transitionend', selesai)
      selesaiRef.current = null
    }
    selesaiRef.current = selesai
    luar.addEventListener('transitionend', selesai)
  }, [tampilan])

  // ── Tampilan ───────────────────────────────────────────────────────────────

  return (
    <div className="tg-latar" style={sBackdrop} onClick={onTutup}>
      <style>{CSS_ANIMASI}</style>
      <div role="dialog" aria-modal="true" aria-labelledby="judul-tunggakan-awal"
        className="tg-muncul" style={sModal} onClick={e => e.stopPropagation()}>

        {/* Judul */}
        <div id="judul-tunggakan-awal" style={{ fontWeight: 700, fontSize: '1.08rem', color: NAVY, lineHeight: 1.3 }}>Input Tunggakan</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: '0.84rem', color: '#64748B' }}>
          <CalendarDays size={15} strokeWidth={1.8} /> Tahun ajaran {data?.tahunAjaran ?? tahunAjaran}
        </div>
        <div style={sGarisPenuh} />

        {/* Isi — tingginya mengalir saat tampilan berganti */}
        {/* Selebar modal (margin negatif) supaya garis tepi-ke-tepi tidak terpotong saat beranimasi */}
        <div ref={luarRef} style={{ margin: '0 -1.5rem' }}><div ref={dalamRef} style={{ display: 'flow-root', padding: '0 1.5rem' }}>

        {sukses && (
          <div role="status" className="tg-masuk" style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#F0FDF4', border: '1.5px solid #BBF7D0', borderRadius: 8, padding: '0.55rem 0.85rem', marginBottom: '0.9rem', fontSize: '0.8rem', fontWeight: 600, color: '#166534' }}>
            <CheckCircle2 size={15} style={{ flexShrink: 0 }} /> {sukses}
          </div>
        )}

        {!siswa ? (
          // ── Pilih siswa ───────────────────────────────────────────────────
          <div key="cari" className="tg-masuk">
            <div style={{ fontSize: '0.88rem', fontWeight: 600, color: NAVY, marginBottom: '0.6rem' }}>Cari siswa</div>
            <div style={sKotakCari}>
              <Search size={16} color="#64748B" style={{ flexShrink: 0 }} />
              <input
                autoFocus
                placeholder="Cari nama atau NIS..."
                value={query}
                onChange={e => { setQuery(e.target.value); setSukses(''); setGalat('') }}
                aria-label="Cari nama atau NIS siswa"
                style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: '0.8rem', color: NAVY, fontFamily: 'inherit', letterSpacing: 'inherit' }}
              />
            </div>

            {kata && <div className="tg-masuk" style={{ ...sPanel, marginTop: '0.5rem' }}>
              {hasil.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '1.4rem 1rem 1.5rem', color: '#AEB4BE', fontSize: '0.8rem', textAlign: 'center' }}>
                  <Frown size={30} strokeWidth={1.4} color="#B4BAC4" />
                  tidak ditemukan siswa “{query.trim()}”
                </div>
              ) : (
                <div style={{ maxHeight: 236, overflowY: 'auto' }}>
                  {hasil.map((s, i) => (
                    <div key={s.id}>
                      {i > 0 && <div style={{ height: 1.5, background: '#fff', margin: '0 0.9rem' }} />}
                      <button type="button" onClick={() => pilihSiswa(s)} className="tg-baris-siswa" style={sBarisSiswa}>
                        <span style={sAvatar}>{inisial(s.nama)}</span>
                        <span style={{ minWidth: 0, textAlign: 'left' }}>
                          <span style={{ display: 'block', fontWeight: 700, fontSize: '0.9rem', color: NAVY }}>{s.nama}</span>
                          <span style={{ display: 'block', fontSize: '0.8rem', color: TEKS_REDUP, marginTop: 1 }}>
                            {s.kelas_nama ?? '—'} &bull; NIS {s.nis ?? '-'}
                          </span>
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>}
          </div>
        ) : (
          // ── Siswa terpilih ────────────────────────────────────────────────
          <div key="siswa">
            <div className="tg-muncul" style={{ ...sPanel, display: 'flex', alignItems: 'center', gap: '0.7rem', padding: '0.6rem 0.8rem' }}>
              <span style={sAvatar}>{inisial(siswa.nama)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 700, fontSize: '0.9rem', color: NAVY }}>{siswa.nama}</span>
                <span style={{ display: 'block', fontSize: '0.78rem', color: TEKS_REDUP, marginTop: 1 }}>Kelas {siswa.kelas_nama ?? '—'}</span>
              </span>
              <button type="button" onClick={lepasSiswa} aria-label="Ganti siswa" title="Ganti siswa"
                style={{ width: 34, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', border: '1px solid #D5D9DF', borderRadius: 6, cursor: 'pointer', color: '#475569', flexShrink: 0 }}>
                <X size={14} />
              </button>
            </div>
            <div style={sGarisPenuh} />

            {muat === 'memuat' && (
              <div aria-busy="true" className="tg-masuk">
                <span role="status" className="skeleton-sr">Memuat data tunggakan…</span>
                {/* Yang pertama tampil sesudah dimuat adalah pertanyaannya */}
                <div style={sTanya}>
                  <span style={{ flex: '1 1 240px', minWidth: 0 }}>
                    <span style={sTeksTanya}>{TANYA_LAMA}</span>
                    <BlokTeks lebar={150} ukuran="0.72rem" />
                  </span>
                  <span style={{ display: 'flex', gap: 8 }}>
                    <Blok lebar={70} tinggi={32} sudut={7} /><Blok lebar={70} tinggi={32} sudut={7} />
                  </span>
                </div>
              </div>
            )}

            {muat === 'gagal' && (
              <div className="tg-masuk" style={{ ...sPanel, padding: '1.25rem 1rem', textAlign: 'center', color: '#B91C1C', fontSize: '0.82rem', fontWeight: 600 }}>
                {galatMuat}
                <div>
                  <button type="button" onClick={() => { setMuat('memuat'); void muatData(siswa.id) }}
                    style={{ marginTop: 8, background: 'none', border: 'none', color: '#B91C1C', fontWeight: 700, fontSize: '0.8rem', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
                    Coba lagi
                  </button>
                </div>
              </div>
            )}

            {/* ── Pertanyaan — selalu tampil, juga kalau semua bulan tahun ajaran ini sudah
                ditagih atau kelasnya belum punya paket ── */}
            {muat === 'siap' && data && data.tahunLama.length > 0 && (
              <div className="tg-masuk" style={sTanya}>
                <span style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <span id="tanya-tunggakan-lama" style={sTeksTanya}>{TANYA_LAMA}</span>
                  <span style={{ display: 'block', fontSize: '0.72rem', color: TEKS_REDUP, marginTop: 2 }}>
                    Sebelum tahun ajaran {data.tahunAjaran}
                  </span>
                </span>
                <span role="group" aria-labelledby="tanya-tunggakan-lama" style={{ display: 'flex', gap: 8 }}>
                  {(['ya', 'tidak'] as const).map(j => (
                    <button key={j} type="button" aria-pressed={jawabanPasti === j} onClick={() => jawab(j)}
                      style={{ ...sBtnJawab, ...(jawabanPasti === j ? { background: NAVY, color: '#fff', border: `1.5px solid ${NAVY}` } : {}) }}>
                      {j === 'ya' ? 'Ya' : 'Tidak'}
                    </button>
                  ))}
                </span>
              </div>
            )}

            {muat === 'siap' && jawabanPasti === 'tidak' && (tersimpanLama > 0 || perubahanLama.length > 0) && (
              <div className="tg-masuk" style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: '0.9rem', fontSize: '0.74rem', color: '#92400E', background: '#FEF3C7', borderRadius: 8, padding: '0.5rem 0.7rem', lineHeight: 1.45 }}>
                <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  {tersimpanLama > 0 && `Tunggakan ${tersimpanLama} bulan dari tahun ajaran sebelumnya yang sudah tersimpan tidak berubah. `}
                  {perubahanLama.length > 0 && 'Isian tahun ajaran sebelumnya yang belum disimpan tidak ikut disimpan. Pilih Ya untuk menyimpannya.'}
                </span>
              </div>
            )}

            {/* ── Tahun ajaran sebelumnya ── */}
            {muat === 'siap' && data && denganLama && (
              <div className="tg-masuk" style={{ marginBottom: '1.1rem' }}>
                <div style={sBarisJudul}><span style={{ fontWeight: 700 }}>Tahun ajaran sebelumnya</span></div>

                {tahunDitampilkan.length > 0 && (
                  <div style={sDaftarTahun}>
                    {tahunDitampilkan.map((t, urut) => {
                      const tampil   = t.bulan.filter(b => b.keadaan !== 'sistem')
                      const terpilih = tampil.filter(b => isianKirim[kunciBulan(b)]?.dipilih)
                      return (
                        <BagianTahun key={t.nama} nama={t.nama} garis={urut > 0}
                          jumlahBulan={terpilih.length}
                          total={terpilih.reduce((s, b) => s + totalBulan(b, isianLama[kunciBulan(b)]), 0)}
                          terkunci={terpilih.filter(b => b.terkunci).length}
                          dihapus={dilepas(t.bulan, isianLama).length}
                          terbuka={tahunBuka === t.nama} bukaTutup={() => bukaTutupTahun(t.nama)}
                          minta={akanDilepas === t.nama} batal={() => setAkanDilepas('')} lepas={() => lepasTahun(t)}
                          silang={adaTersimpan(t) ? null : () => { if (adaIsianBaru(t)) setAkanDilepas(t.nama); else lepasTahun(t) }}>
                          {tampil.length === 0 ? (
                            <div style={sCatatanKosong}>
                              <Frown size={28} strokeWidth={1.4} color="#B4BAC4" />
                              Semua bulan di tahun ajaran {t.nama} sudah ditagih SiKu untuk siswa ini.
                            </div>
                          ) : (
                            <IsiTahun t={t} tampil={tampil} isian={isianLama} umum={umum[t.nama] ?? {}} sendiri={sendiri}
                              ubahUmum={(nama, ketikan) => ubahUmum(t, nama, ketikan)}
                              pilih={(daftar, dipilih) => pilihBulanLama(t, daftar, dipilih)}
                              tanpaRutin={tanpaRutin} bulanLain={bulanLain} ubahLain={ubahLain} pindahLain={pindahLain}
                              aturTerbuka={aturBuka.has(t.nama)} ubahAtur={buka => ubahAtur(t.nama, buka)}>
                              {/* Semua kartu tetap ada dan dilipat satu per satu, supaya memilih bulan
                                  selagi daftarnya terbuka tidak membuat modal melompat */}
                              {tampil.map(b => (
                                <Lipat key={kunciBulan(b)} buka={!!isianLama[kunciBulan(b)]?.dipilih}>
                                  <div style={{ padding: '8px 4px 4px' }}>
                                    <KartuBulan b={b} isi={isianLama[kunciBulan(b)]} terbuka={terbuka.has(kunciBulan(b))}
                                      ubahNominal={ubahNominalLama} ubahTerbuka={() => ubahTerbuka(kunciBulan(b))}
                                      ikuti={sendiri.has(kunciBulan(b)) ? () => ikutiUmum(t, b) : null} />
                                  </div>
                                </Lipat>
                              ))}
                            </IsiTahun>
                          )}
                        </BagianTahun>
                      )
                    })}
                  </div>
                )}

                {/* Yang pertama langsung berupa pilihan; berikutnya lewat tombol +. Yang sudah
                    ditambahkan tidak ada di pilihan, dan tombolnya hilang kalau sudah semua. */}
                {tahunTersisa.length > 0 && (tahunDitampilkan.length === 0 || menambah ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
                      <select value="" onChange={e => tambahTahun(e.target.value)} autoFocus={menambah}
                        aria-label="Pilih tahun ajaran sebelumnya" style={sPilihTahun}>
                        <option value="">Pilih tahun ajaran</option>
                        {tahunTersisa.map(t => <option key={t.nama} value={t.nama}>{t.nama}</option>)}
                      </select>
                      <ChevronDown size={15} color="#64748B" style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                    </div>
                    {tahunDitampilkan.length > 0 && (
                      <button type="button" onClick={() => setMenambah(false)} aria-label="Batal menambah tahun ajaran" title="Batal"
                        style={{ width: 38, height: 38, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', border: '1.5px solid #E2E5EA', borderRadius: 8, color: '#475569', cursor: 'pointer' }}>
                        <X size={15} />
                      </button>
                    )}
                  </div>
                ) : (
                  <button type="button" onClick={() => setMenambah(true)} style={sBtnTambah}>
                    <Plus size={15} strokeWidth={2.4} /> Tambah tahun ajaran
                  </button>
                ))}
              </div>
            )}

            {muat === 'siap' && data && denganLama && (
              <div style={{ borderTop: '1.5px dashed #E2E5EA', paddingTop: '0.9rem', marginBottom: '0.6rem', fontSize: '0.78rem', fontWeight: 700, color: NAVY }}>
                Tahun ajaran {data.tahunAjaran}
              </div>
            )}

            {/* ── Tahun ajaran aktif ── */}
            {muat === 'siap' && data && jawabanPasti && (
              bulanTampil.length === 0 ? (
                <div className="tg-masuk" style={sCatatanKosong}>
                  <Frown size={28} strokeWidth={1.4} color="#B4BAC4" />
                  {data.bulan.length === 0
                    ? `Tahun ajaran ${data.tahunAjaran} dimulai bulan ini, jadi belum ada bulan sebelumnya untuk diisi.`
                    : 'Semua bulan sebelumnya sudah ditagih SiKu untuk siswa ini, jadi tidak ada tunggakan yang perlu diisi di sini.'}
                </div>
              ) : (
                <div className="tg-masuk">
                  <div style={{ ...sBarisJudul, flexWrap: 'wrap', gap: '0.25rem 1rem' }}>
                    <span>Bulan yang belum dibayar</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#64748B', whiteSpace: 'nowrap' }}>
                      <CalendarDays size={13} strokeWidth={1.8} /> {jumlahBulan} bulan belum dibayar
                      <TombolPilihSemua daftar={bulanTampil} isian={isian} pilih={pilihBulanAktif} jarak />
                    </span>
                  </div>

                  {data.tanpaPaket && (
                    <div style={{ ...sCatatanKosong, marginBottom: '0.6rem' }}>
                      <Frown size={28} strokeWidth={1.4} color="#B4BAC4" />
                      Kelas siswa ini belum masuk paket tahun ajaran {data.tahunAjaran}, jadi belum ada komponen yang bisa diisi.
                    </div>
                  )}

                  <div style={{ ...sDaftarKartu, maxHeight: denganLama ? 300 : 360 }}>
                    {bulanTampil.map((b, i) => (
                      // Kartu muncul berurutan, sedikit bergiliran
                      <div key={kunciBulan(b)} className="tg-masuk" style={{ animationDelay: `${60 + i * 45}ms` }}>
                        <KartuBulan b={b} isi={isian[kunciBulan(b)]} terbuka={terbuka.has(kunciBulan(b))}
                          ubahBulan={ubahBulan(setIsian)} ubahNominal={ubahNominal(setIsian)} ubahTerbuka={() => ubahTerbuka(kunciBulan(b))} />
                      </div>
                    ))}
                  </div>

                  <div style={sCatatanKecil}>
                    <Info size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>
                      Nominal diisi otomatis dari <strong style={{ color: '#475569' }}>paket kelas</strong> siswa.
                      Klik <strong style={{ color: '#475569' }}>rincian</strong> untuk lihat atau ubah per komponen.
                    </span>
                  </div>
                </div>
              )
            )}

            {/* ── Ringkasan kedua bagian ── */}
            {muat === 'siap' && data && jawabanPasti && (bulanTampil.length > 0 || denganLama) && (
              <div className="tg-masuk">
                {akanDihapus.length > 0 && (
                  <div style={{ fontSize: '0.74rem', color: '#B91C1C', fontWeight: 600, marginTop: '0.4rem' }}>
                    Tunggakan {akanDihapus.map(labelBulan).join(', ')} akan dihapus saat disimpan.
                  </div>
                )}

                <div style={{ borderTop: '1.5px dashed #E2E5EA', margin: '0.9rem 0' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                  <span>
                    <span style={{ display: 'block', fontSize: '0.95rem', fontWeight: 500, color: NAVY }}>Total tunggakan</span>
                    <span style={{ display: 'block', fontSize: '0.72rem', color: TEKS_REDUP, marginTop: 2 }}>{bulanDipilih.length + lamaDipilih.length} bulan dipilih</span>
                  </span>
                  <span style={{ fontSize: '0.98rem', fontWeight: 600, color: NAVY, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    Total: {formatRp(totalDipilih)}
                  </span>
                </div>
              </div>
            )}

          </div>
        )}

        {galat && (
          <div role="alert" className="tg-masuk" style={{ background: '#FEE2E2', color: '#B91C1C', borderRadius: 8, padding: '0.55rem 0.8rem', fontSize: '0.8rem', fontWeight: 600, marginTop: '0.9rem' }}>
            {galat}
          </div>
        )}
        {siswa && <div style={{ ...sGarisPenuh, marginTop: '0.9rem' }} />}

        </div></div>

        {/* Tombol */}
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: siswa ? 0 : '1.6rem' }}>
          <button type="button" onClick={onTutup} style={sBtnBatal}>Batal</button>
          <button type="button" onClick={simpan} disabled={menyimpan}
            style={{ ...sBtnSimpan, opacity: menyimpan ? 0.6 : 1, cursor: menyimpan ? 'progress' : 'pointer' }}>
            {menyimpan ? 'Menyimpan...' : siswa ? 'Simpan Siswa' : 'Simpan'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Isi yang dilipat: tinggi baris grid 0fr ↔ 1fr dianimasikan. Isinya selalu ada di DOM;
 * saat tertutup `inert`, jadi tidak bisa dijangkau Tab.
 */
function Lipat({ buka, children }: { buka: boolean; children: React.ReactNode }) {
  return (
    <div className="tg-gerak" style={{ display: 'grid', gridTemplateRows: buka ? '1fr' : '0fr', transition: `grid-template-rows ${DURASI_LIPAT}ms ${KURVA}` }}>
      <div style={{ minHeight: 0, overflow: 'hidden' }} inert={!buka}>{children}</div>
    </div>
  )
}

// ── Satu tahun ajaran sebelumnya ──────────────────────────────────────────────

/**
 * Bagian yang bisa dilipat. Kepalanya tetap menyebut jumlah bulan dan totalnya saat
 * tertutup, termasuk bulan terkunci dan yang akan dihapus, supaya tidak ada yang
 * tersembunyi di dalamnya.
 */
function BagianTahun({ nama, garis, jumlahBulan, total, terkunci, dihapus, terbuka, bukaTutup, silang, minta, batal, lepas, children }: {
  nama:        string
  garis:       boolean
  jumlahBulan: number
  total:       number
  terkunci:    number
  dihapus:     number
  terbuka:     boolean
  bukaTutup:   () => void
  /** null = punya data tersimpan, jadi tidak bisa dikeluarkan */
  silang:      (() => void) | null
  /** Sedang meminta konfirmasi membuang isian yang belum disimpan */
  minta:       boolean
  batal:       () => void
  lepas:       () => void
  children:    React.ReactNode
}) {
  return (
    <section aria-label={`Tahun ajaran ${nama}`} className="tg-masuk" style={{ borderTop: garis ? '1.5px solid #E2E5EA' : 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', paddingRight: silang ? 8 : 0 }}>
        <button type="button" onClick={bukaTutup} aria-expanded={terbuka} style={sKepalaTahun}>
          <span style={{ fontSize: '0.86rem', fontWeight: 700, color: NAVY, whiteSpace: 'nowrap' }}>{nama}</span>
          <span style={{ flex: 1, minWidth: 0, textAlign: 'right', fontSize: '0.76rem', color: jumlahBulan > 0 ? '#475569' : TEKS_REDUP, fontVariantNumeric: 'tabular-nums' }}>
            {jumlahBulan > 0 ? <>{jumlahBulan} bulan · <span style={{ whiteSpace: 'nowrap' }}>{formatRp(total)}</span></> : 'Belum ada bulan dipilih'}
            {terkunci > 0 && ` · ${terkunci} terkunci`}
            {dihapus > 0 && <span style={{ color: '#B91C1C', fontWeight: 600 }}>{` · ${dihapus} akan dihapus`}</span>}
          </span>
          <ChevronRight size={16} className="tg-gerak" color={TEKS_REDUP}
            style={{ flexShrink: 0, transition: `transform ${DURASI_LIPAT}ms ${KURVA}`, transform: terbuka ? 'rotate(90deg)' : 'none' }} />
        </button>
        {silang && (
          <button type="button" onClick={silang} aria-label={`Keluarkan tahun ajaran ${nama}`} title="Keluarkan dari daftar" style={sBtnSilang}>
            <X size={14} />
          </button>
        )}
      </div>

      {minta && (
        <div role="alert" className="tg-masuk" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem 0.75rem', background: '#FEF3C7', color: '#92400E', padding: '0.55rem 0.9rem', fontSize: '0.76rem', lineHeight: 1.45 }}>
          <span style={{ flex: '1 1 200px' }}>Isian {nama} belum disimpan. Buang isiannya?</span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={batal} style={sBtnKecil}>Batal</button>
            <button type="button" onClick={lepas} style={{ ...sBtnKecil, background: '#B91C1C', color: '#fff', border: '1.5px solid #B91C1C' }}>Ya, buang</button>
          </span>
        </div>
      )}

      <Lipat buka={terbuka}>
        <div style={{ padding: '0.35rem 0.8rem 0.85rem', opacity: terbuka ? 1 : 0, transition: `opacity ${terbuka ? 260 : 160}ms ease` }}>
          {children}
        </div>
      </Lipat>
    </section>
  )
}

/**
 * Pilih semua bulan yang bisa diubah. Mengosongkan HANYA melepas bulan baru: melepas
 * bulan tersimpan berarti menghapusnya, dan itu tidak boleh terjadi dengan satu klik.
 */
function TombolPilihSemua({ daftar, isian, pilih, jarak = false }: {
  daftar: BulanTunggakanAwal[]
  isian:  Isian
  pilih:  (daftar: BulanTunggakanAwal[], dipilih: boolean) => void
  jarak?: boolean
}) {
  const bisa  = daftar.filter(bisaDipilih)
  const belum = bisa.filter(b => !isian[kunciBulan(b)]?.dipilih)
  const baru  = bisa.filter(b => b.keadaan === 'kosong')
  if (bisa.length < 2 || (belum.length === 0 && baru.length === 0)) return null
  const semua = belum.length === 0
  return (
    <button type="button" onClick={() => pilih(semua ? baru : belum, !semua)}
      style={{ ...sBtnTautan, marginLeft: jarak ? 8 : 0 }}>
      {!semua ? 'Pilih semua' : baru.length < bisa.length ? 'Kosongkan yang baru' : 'Kosongkan'}
    </button>
  )
}

/** Nominal per bulan (diisi sekali), petak bulan, "Bukan bulanan", dan "Atur per bulan" untuk pengecualian */
function IsiTahun({
  t, tampil, isian, umum, sendiri, tanpaRutin, bulanLain, ubahUmum, ubahLain, pindahLain, pilih, aturTerbuka, ubahAtur, children,
}: {
  t:           TahunAjaranLama
  /** Bulan yang bisa diisi atau sudah berisi tunggakan */
  tampil:      BulanTunggakanAwal[]
  isian:       Isian
  umum:        NominalUmum
  sendiri:     Set<string>
  /** Bulan yang hanya berisi komponen "Bukan bulanan" */
  tanpaRutin:  Set<string>
  /** Bulan yang dipilih untuk isian "Bukan bulanan" yang masih kosong */
  bulanLain:   Record<string, string>
  ubahUmum:    (nama: string, ketikan: string) => void
  ubahLain:    (baris: BarisLain, b: BulanTunggakanAwal, ketikan: string) => void
  pindahLain:  (baris: BarisLain, dari: BulanTunggakanAwal, kunciTujuan: string) => void
  pilih:       (daftar: BulanTunggakanAwal[], dipilih: boolean) => void
  aturTerbuka: boolean
  ubahAtur:    (buka: boolean) => void
  /** Kartu tiap bulan; yang tidak dipilih terlipat */
  children:    React.ReactNode
}) {
  // Komponen semua bulan baru sama, jadi cukup dibaca dari yang pertama. Tanpa bulan baru
  // nominal per bulan tidak berpengaruh ke mana pun, jadi tidak ditampilkan.
  const contoh  = tampil.find(b => b.keadaan === 'kosong')
  const rutin   = contoh?.komponen.filter(adalahRutin) ?? []
  const dipilih = tampil.filter(b => isian[kunciBulan(b)]?.dipilih)
  // Bulan tersimpan tidak mengikuti nominal per bulan, jadi tidak punya "khusus"
  const khusus  = (b: BulanTunggakanAwal): boolean => b.keadaan === 'kosong' && (sendiri.has(kunciBulan(b))
    || adaLain(b, isian[kunciBulan(b)]?.nominal ?? {}))
  // Petak bulan hanya menyangkut bagian bulanannya
  const isianPetak: Isian = Object.fromEntries(Object.entries(isian)
    .map(([kunci, isi]) => [kunci, tanpaRutin.has(kunci) ? { ...isi, dipilih: false } : isi]))
  const barisLain   = susunBarisLain(tampil)
    .flatMap(baris => { const b = bulanBaris(baris, isian, bulanLain[baris.cakupan]); return b ? [{ baris, b }] : [] })
  const terbuka     = aturTerbuka && dipilih.length > 0

  const tersimpan   = tampil.some(b => b.keadaan === 'manual')
  // Selalu tampil: kalau baru muncul saat mengetik nominal, isian yang sedang diketik bergeser
  const keterangan  = [
    ...(contoh ? [{ warna: WARNA_KHUSUS, teks: 'Nominal khusus' }] : []),
    ...(tersimpan ? [{ warna: WARNA_TERSIMPAN, teks: 'Tersimpan' }] : []),
  ]

  return (
    <>
      {rutin.length > 0 && (
        <div style={{ marginBottom: '0.9rem' }}>
          <div style={sBarisJudul}>
            <span>Nominal per bulan <span style={{ color: TEKS_REDUP }}>(sisa yang masih terutang)</span></span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))', gap: '0.5rem 0.65rem' }}>
            {rutin.map(k => (
              <KotakNominal key={k.komponen_id} besar nama={k.nama} warna={k.warna} judul={k.nama}
                label={`Nominal ${k.nama} per bulan ${t.nama}`}
                nilaiTampil={umum[kunciKomponen(k.nama)] ? Number(umum[kunciKomponen(k.nama)]).toLocaleString('id-ID') : ''}
                ubah={ketikan => ubahUmum(k.nama, ketikan)} />
            ))}
          </div>
        </div>
      )}

      <div style={sBarisJudul}>
        <span>Bulan yang menunggak</span>
        <TombolPilihSemua daftar={tampil} isian={isianPetak} pilih={pilih} />
      </div>
      <div role="group" aria-label={`Bulan yang menunggak ${t.nama}`}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))', gap: 6 }}>
        {tampil.map(b => (
          <PetakBulan key={kunciBulan(b)} b={b} isi={isianPetak[kunciBulan(b)]} khusus={khusus(b)}
            hanyaLain={tanpaRutin.has(kunciBulan(b)) && adaLain(b, isian[kunciBulan(b)]?.nominal ?? {})}
            klik={() => pilih([b], !isianPetak[kunciBulan(b)]?.dipilih)} />
        ))}
      </div>
      {keterangan.length > 0 && (
        <div style={{ display: 'flex', gap: '0.9rem', flexWrap: 'wrap', marginTop: 7, fontSize: '0.68rem', color: TEKS_REDUP }}>
          {keterangan.map(x => (
            <span key={x.teks} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Titik warna={x.warna} /> {x.teks}</span>
          ))}
        </div>
      )}
      {rutin.length > 0 && tersimpan && (
        <div style={{ ...sCatatanKecil, marginTop: '0.5rem' }}>
          <Info size={12} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>Nominal per bulan hanya untuk bulan baru. Bulan yang sudah tersimpan tidak ikut berubah.</span>
        </div>
      )}

      {barisLain.length > 0 && (
        <div role="group" aria-label={`Bukan bulanan ${t.nama}`} style={{ marginTop: '1rem', borderTop: '1px solid #E9ECF1', paddingTop: '0.8rem' }}>
          <div style={{ ...sBarisJudul, marginBottom: 2 }}>
            <span>Bukan bulanan <span style={{ color: TEKS_REDUP }}>(sisa yang masih terutang)</span></span>
          </div>
          <div style={{ fontSize: '0.72rem', color: TEKS_REDUP, lineHeight: 1.45, marginBottom: '0.35rem' }}>
            Diisi sekali dan dicatat di bulan yang dipilih. Tagihan bulanan di bulan itu tidak ikut tertagih.
          </div>
          {barisLain.map(({ baris, b }) => (
            <BarisBukanBulanan key={baris.cakupan} tahun={t.nama} baris={baris} b={b} isian={isian}
              ubah={ketikan => ubahLain(baris, b, ketikan)} pindah={kunci => pindahLain(baris, b, kunci)} />
          ))}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.25rem 0.75rem', marginTop: '0.8rem', fontSize: '0.74rem', color: '#64748B' }}>
        <span style={{ flex: '1 1 200px' }}>
          {dipilih.length === 0 ? 'Pilih bulannya dulu untuk mengatur nominal yang berbeda' : 'Ada bulan yang nominalnya berbeda?'}
        </span>
        <button type="button" onClick={() => ubahAtur(!terbuka)} disabled={dipilih.length === 0} aria-expanded={terbuka}
          style={{ ...sBtnTautan, display: 'inline-flex', alignItems: 'center', gap: 3, opacity: dipilih.length === 0 ? 0.45 : 1, cursor: dipilih.length === 0 ? 'not-allowed' : 'pointer' }}>
          Atur per bulan
          <ChevronRight size={14} className="tg-gerak"
            style={{ transition: `transform ${DURASI_LIPAT}ms ${KURVA}`, transform: terbuka ? 'rotate(90deg)' : 'none' }} />
        </button>
      </div>
      {/* Tidak ikut tertutup saat semua bulan dilepas: kartunya sudah terlipat sendiri, dan dua
          lipatan bersamaan membuat tingginya menyusut dua kali lebih cepat */}
      <Lipat buka={aturTerbuka}>
        <div style={{ opacity: aturTerbuka ? 1 : 0, transition: `opacity ${aturTerbuka ? 260 : 160}ms ease` }}>
          {/* Jarak antarkartu ada di dalam lipatannya, jadi kartu yang terlipat tidak menyisakan celah */}
          <div style={{ maxHeight: 300, overflowY: 'auto' }}>{children}</div>
        </div>
      </Lipat>
    </>
  )
}

/** Nama komponen, nominalnya, dan bulan tempat nominal itu dicatat */
function BarisBukanBulanan({ tahun, baris, b, isian, ubah, pindah }: {
  tahun:  string
  baris:  BarisLain
  b:      BulanTunggakanAwal
  isian:  Isian
  ubah:   (ketikan: string) => void
  pindah: (kunciTujuan: string) => void
}) {
  const id      = komponenCakupan(b, baris.cakupan)?.komponen_id ?? ''
  const isi     = isian[kunciBulan(b)]
  const nominal = isi?.dipilih ? nilai(isi.nominal[id]) : 0
  const mati    = !bisaDiubah(b)
  const pendek  = (x: BulanTunggakanAwal) => { const [bulan, thn] = labelBulan(x).split(' '); return `${bulan.slice(0, 3)} ${thn}` }
  // Dua semester komponen yang sama dibedakan dari rentang bulannya
  const rentang = `${pendek(baris.bulan[0])} – ${pendek(baris.bulan[baris.bulan.length - 1])}`
  const sebutan = baris.jenis === 'per_semester' ? `${baris.nama} semester ${rentang}` : `${baris.nama} ${tahun}`
  const tujuan  = baris.bulan.filter(x => x === b || (bisaDiubah(x) && (x.keadaan === 'kosong' || isian[kunciBulan(x)]?.dipilih)))

  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.3rem 0.6rem', padding: '0.4rem 0' }}>
      <span style={{ flex: '1 1 170px', minWidth: 0 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 600, color: NAVY }}>
          <Titik warna={baris.warna ?? WARNA_KOMPONEN} /> {baris.nama}
        </span>
        <span style={{ display: 'block', fontSize: '0.68rem', color: TEKS_REDUP, marginTop: 1, paddingLeft: 12 }}>
          {mati && b.terkunci ? b.terkunci : baris.jenis === 'per_semester' ? `Semester ${rentang}` : 'Sekali setahun'}
        </span>
      </span>
      <span style={{ display: 'flex', gap: 6 }}>
        <label style={{ ...sIsianLain, width: 132, gap: 4, background: mati ? '#F1F5F9' : '#fff' }}>
          <span style={{ color: '#64748B' }}>Rp</span>
          <input type="text" inputMode="numeric" placeholder="0" disabled={mati} aria-label={`Nominal ${sebutan}`}
            value={nominal > 0 ? nominal.toLocaleString('id-ID') : ''} onChange={e => ubah(e.target.value)}
            style={{ width: '100%', minWidth: 0, border: 'none', outline: 'none', background: 'transparent', padding: 0, fontSize: 'inherit', color: NAVY, fontFamily: 'inherit', letterSpacing: 'inherit', fontVariantNumeric: 'tabular-nums' }} />
        </label>
        <select value={kunciBulan(b)} disabled={mati} onChange={e => pindah(e.target.value)} aria-label={`Bulan ${sebutan}`}
          style={{ ...sIsianLain, width: 100, color: NAVY, fontFamily: 'inherit', letterSpacing: 'inherit', background: mati ? '#F1F5F9' : '#fff', cursor: mati ? 'not-allowed' : 'pointer' }}>
          {tujuan.map(x => <option key={kunciBulan(x)} value={kunciBulan(x)}>{pendek(x)}</option>)}
        </select>
      </span>
    </div>
  )
}

const Titik = ({ warna }: { warna: string }) => (
  <span style={{ width: 6, height: 6, borderRadius: '50%', background: warna, flexShrink: 0 }} />
)

/** Satu petak bulan: dipilih dengan klik, menampilkan totalnya supaya perbedaannya langsung terlihat */
function PetakBulan({ b, isi, khusus, hanyaLain, klik }: {
  b:         BulanTunggakanAwal
  isi:       IsianBulan | undefined
  khusus:    boolean
  /** Tidak dipilih, tetapi berisi komponen "Bukan bulanan" — totalnya tetap ditampilkan */
  hanyaLain: boolean
  klik:      () => void
}) {
  const dipilih   = !!isi?.dipilih
  const terkunci  = !!b.terkunci
  const tersimpan = b.keadaan === 'manual'
  const dihapus   = tersimpan && !terkunci && !dipilih
  const total     = totalBulan(b, isi)
  const [bulan, tahun] = labelBulan(b).split(' ')
  const nyala  = dipilih && !terkunci
  const warna  = dihapus ? '#B91C1C' : nyala ? NAVY : '#64748B'
  return (
    <button type="button" onClick={klik} disabled={!bisaDipilih(b)} aria-pressed={dipilih} aria-label={labelBulan(b)}
      title={[labelBulan(b), dipilih ? formatRp(total) : null, b.terkunci, dihapus ? 'Akan dihapus saat disimpan' : tersimpan ? 'Tersimpan' : null, hanyaLain ? `Bukan bulanan ${formatRp(total)}` : khusus && dipilih ? 'Nominal khusus' : null].filter(Boolean).join(' · ')}
      style={{
        position: 'relative', height: 50, padding: '0 4px', borderRadius: 8, fontFamily: 'inherit', letterSpacing: 'inherit',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
        border: `1.5px solid ${dihapus ? '#FCA5A5' : nyala ? NAVY : '#D5DAE2'}`,
        background: dihapus ? '#FEF2F2' : terkunci ? '#E9EDF2' : nyala ? '#EAF0FA' : '#fff',
        color: warna, cursor: terkunci ? 'not-allowed' : 'pointer',
        transition: 'background-color 160ms ease, color 160ms ease',
      }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
        {terkunci ? <Lock size={10} /> : nyala ? <Check size={11} strokeWidth={3} /> : null}
        {bulan.slice(0, 3)} {tahun}
      </span>
      <span style={{ fontSize: '0.64rem', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: nyala && total === 0 ? '#B45309' : warna }}>
        {dihapus ? 'Dihapus' : !dipilih && !hanyaLain ? '—' : total === 0 ? 'Belum diisi' : total.toLocaleString('id-ID')}
      </span>
      {((khusus && (dipilih || hanyaLain)) || tersimpan) && (
        <span aria-hidden style={{ position: 'absolute', top: -5, right: -4, display: 'flex', padding: 2, borderRadius: 8, background: '#fff' }}>
          {khusus && (dipilih || hanyaLain) && <Titik warna={WARNA_KHUSUS} />}
          {tersimpan && <Titik warna={WARNA_TERSIMPAN} />}
        </span>
      )}
    </button>
  )
}

/** Nama komponen berwarna dengan kolom nominalnya */
function KotakNominal({ nama, warna: warnaKomponen, judul, label, nilaiTampil, ubah, mati = false, pudar = false, besar = false }: {
  nama:        string
  warna:       string | null
  judul:       string
  label:       string
  nilaiTampil: string
  ubah:        (ketikan: string) => void
  mati?:       boolean
  pudar?:      boolean
  /** Untuk nominal per bulan, isian utamanya */
  besar?:      boolean
}) {
  const warna = warnaKomponen ?? WARNA_KOMPONEN
  const huruf = besar ? '0.78rem' : '0.66rem'
  // Mulai Rp 1.000.000 angkanya butuh tempat lebih; nama yang terpotong tetap terbaca di title
  const lebarIsian = nilaiTampil.length > 7 ? '58%' : besar ? '52%' : '45%'
  return (
    <label title={judul}
      style={{ display: 'flex', height: besar ? 36 : 28, border: `2px solid ${warna}`, borderRadius: besar ? 6 : 4, overflow: 'hidden', background: warna, cursor: mati ? 'default' : 'text', opacity: pudar ? 0.75 : 1 }}>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 4, padding: '0 0.3rem 0 0.4rem', color: '#fff', fontSize: huruf, fontWeight: 500 }}>
        <span style={{ width: 4, height: 4, borderRadius: '50%', background: '#fff', flexShrink: 0 }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nama}</span>
      </span>
      <span className="tg-gerak" style={{ width: lebarIsian, transition: 'width 160ms ease', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 3, background: '#fff', padding: besar ? '0 0.5rem' : '0 0.3rem', borderRadius: besar ? 4 : 2 }}>
        <span style={{ fontSize: huruf, color: '#64748B' }}>Rp</span>
        <input type="text" inputMode="numeric" value={nilaiTampil} placeholder="0" disabled={mati} aria-label={label}
          onChange={e => ubah(e.target.value)}
          style={{ width: '100%', minWidth: 0, border: 'none', outline: 'none', background: 'transparent', padding: 0, fontSize: besar ? '0.8rem' : '0.68rem', color: NAVY, fontFamily: 'inherit', letterSpacing: 'inherit', fontVariantNumeric: 'tabular-nums' }} />
      </span>
    </label>
  )
}

// ── Satu bulan ────────────────────────────────────────────────────────────────

function KartuBulan({ b, isi, terbuka, ubahBulan, ubahNominal, ubahTerbuka, ikuti = null }: {
  b:           BulanTunggakanAwal
  isi:         IsianBulan | undefined
  terbuka:     boolean
  /** Tanpa ini kartunya tanpa centang: bulannya dipilih lewat petak bulan */
  ubahBulan?:  (b: BulanTunggakanAwal, dipilih: boolean) => void
  ubahNominal: (b: BulanTunggakanAwal, komponenId: string, ketikan: string) => void
  ubahTerbuka: () => void
  /** Terisi = nominalnya diatur sendiri; dipanggil untuk kembali mengikuti nominal per bulan */
  ikuti?:      (() => void) | null
}) {
  if (b.keadaan === 'sistem') {
    return (
      <div style={{ ...sKartu, display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 0.9rem', background: '#F8FAFC', boxShadow: 'none' }}>
        <CheckCircle2 size={20} color="#B4BAC4" strokeWidth={1.8} style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, fontSize: '0.8rem', fontWeight: 600, color: '#94A3B8' }}>{labelBulan(b)}</span>
        <span style={{ fontSize: '0.74rem', color: '#94A3B8' }}>Sudah ditagih SiKu</span>
      </div>
    )
  }

  const terkunci  = !!b.terkunci
  const dipilih   = !!isi?.dipilih
  const tanpaIsi  = b.komponen.length === 0
  const nominal   = nominalBulan(b, isi)
  const total     = totalBulan(b, isi)
  const chip      = nominal.filter(x => x.nominal > 0)

  return (
    <div className="tg-gerak" style={{
      ...sKartu, opacity: tanpaIsi ? 0.7 : 1,
      // Kartu yang dicentang sedikit lebih tegas, berpindahnya halus
      borderColor: dipilih ? '#D5DAE2' : '#EEF0F3',
      boxShadow: dipilih ? '0 2px 10px rgba(26,44,78,0.16)' : sKartu.boxShadow,
      transition: 'border-color 200ms ease, box-shadow 200ms ease',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem 0.75rem', padding: '0.7rem 0.9rem' }}>
        {terkunci ? (
          <span title={b.terkunci ?? ''} style={{ width: 20, height: 20, borderRadius: 4, background: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Lock size={12} color="#475569" />
          </span>
        ) : ubahBulan && (
          <input type="checkbox" checked={dipilih} disabled={tanpaIsi} aria-label={labelBulan(b)}
            onChange={e => ubahBulan(b, e.target.checked)} style={sCentang} />
        )}

        <div style={{ flex: '1 1 150px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 600, color: NAVY, whiteSpace: 'nowrap' }}>{labelBulan(b)}</span>
            {terkunci && <span style={{ ...sLencana, color: '#475569', background: '#E2E8F0' }}>{b.terkunci}</span>}
            {ikuti && <span style={{ ...sLencana, color: '#9A3412', background: '#FFEDD5' }}>Diatur sendiri</span>}
            {!terkunci && b.keadaan === 'manual' && (dipilih
              ? <span style={{ ...sLencana, color: '#92400E', background: '#FEF3C7' }}>Tersimpan</span>
              : <span style={{ ...sLencana, color: '#B91C1C', background: '#FEE2E2' }}>Akan dihapus</span>)}
          </div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4, minHeight: 15 }}>
            {tanpaIsi
              ? <span style={{ fontSize: '0.68rem', color: TEKS_REDUP }}>Tidak ada komponen</span>
              : chip.length === 0
                ? <span style={{ fontSize: '0.68rem', color: TEKS_REDUP }}>Belum ada nominal</span>
                : chip.map(({ k }) => (
                    <span key={k.komponen_id} style={{ fontSize: '0.62rem', fontWeight: 600, color: '#fff', background: k.warna ?? WARNA_KOMPONEN, borderRadius: 20, padding: '1px 8px', lineHeight: 1.5, whiteSpace: 'nowrap' }}>
                      {k.nama}
                    </span>
                  ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginLeft: 'auto' }}>
          <span style={{ fontSize: '0.86rem', fontWeight: 600, color: NAVY, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            Total: {formatRp(total)}
          </span>
          {!tanpaIsi && (
            <button type="button" onClick={ubahTerbuka} aria-expanded={terbuka}
              style={{ display: 'flex', alignItems: 'center', gap: 3, background: 'none', border: 'none', padding: '2px 0 2px 6px', cursor: 'pointer', color: TEKS_REDUP, fontSize: '0.72rem', fontFamily: 'inherit', letterSpacing: 'inherit' }}>
              Rincian
              <ChevronRight size={14} className="tg-gerak"
                style={{ transition: `transform ${DURASI_LIPAT}ms ${KURVA}`, transform: terbuka ? 'rotate(90deg)' : 'none' }} />
            </button>
          )}
        </div>
      </div>

      {!tanpaIsi && (
        <Lipat buka={terbuka}>
        <div style={{
          borderTop: '1px solid #EEF0F3', padding: '0.55rem 0.9rem 0.8rem',
          opacity: terbuka ? 1 : 0, transform: terbuka ? 'none' : 'translateY(-4px)',
          transition: `opacity ${terbuka ? 260 : 160}ms ease, transform ${DURASI_LIPAT}ms ${KURVA}`,
        }}>
          <div style={{ fontSize: '0.68rem', color: TEKS_REDUP, marginBottom: '0.45rem' }}>Rincian komponen</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '0.5rem 0.65rem' }}>
            {/* Bulan terkunci hanya menampilkan yang tersimpan */}
            {nominal.filter(x => !terkunci || x.nominal > 0).map(({ k, nominal: n }) => (
              <KotakNominal key={k.komponen_id} nama={k.nama} warna={k.warna} mati={terkunci || !!k.tetap} pudar={!!k.tetap}
                judul={k.tetap ? `${k.nama} — komponennya sudah dihapus, jadi nominalnya tidak bisa diubah` : k.nama}
                label={`Nominal ${k.nama} ${labelBulan(b)}`}
                nilaiTampil={isi ? (isi.nominal[k.komponen_id] ? Number(isi.nominal[k.komponen_id]).toLocaleString('id-ID') : '') : n.toLocaleString('id-ID')}
                ubah={ketikan => ubahNominal(b, k.komponen_id, ketikan)} />
            ))}
          </div>
          <Lipat buka={!!ikuti}>
            <button type="button" onClick={ikuti ?? undefined} style={{ ...sBtnTautan, marginTop: '0.6rem' }}>Ikuti nominal per bulan lagi</button>
          </Lipat>
          {terkunci && (
            <div style={{ fontSize: '0.68rem', color: TEKS_REDUP, marginTop: '0.45rem' }}>
              Sudah tidak bisa diubah. Sisanya dibayar lewat Catat Pembayaran.
            </div>
          )}
        </div>
        </Lipat>
      )}
    </div>
  )
}

// ── Gaya ──────────────────────────────────────────────────────────────────────

const sBackdrop: React.CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 9999,
  background: 'rgba(18,47,102,0.45)',
  backdropFilter: 'blur(4px)',
  WebkitBackdropFilter: 'blur(4px)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  padding: '1rem',
}

const sIsianLain: React.CSSProperties = {
  display: 'flex', alignItems: 'center', height: 34, padding: '0 0.5rem', boxSizing: 'border-box',
  border: '1.5px solid #D5DAE2', borderRadius: 7, fontSize: '0.78rem',
}

// Mockup Figma memakai DM Sans dengan jarak huruf rapat
const sModal: React.CSSProperties = {
  background: '#fff', borderRadius: 14, padding: '1.25rem 1.5rem 1.4rem', width: '100%', maxWidth: 600,
  boxShadow: '0 24px 64px rgba(18,47,102,0.22)', position: 'relative', maxHeight: '92vh', overflowY: 'auto',
  fontFamily: 'var(--font-dm-sans), sans-serif', letterSpacing: '-0.02em',
}

const sGarisPenuh: React.CSSProperties = { borderTop: '1.5px solid #E7E9EC', margin: '0.9rem -1.5rem 1rem' }

const sKotakCari: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, height: 40, padding: '0 0.75rem',
  background: '#fff', border: '1.5px solid #E2E5EA', borderRadius: 8, boxShadow: '0 2px 6px rgba(26,44,78,0.10)',
}

const sPanel: React.CSSProperties = {
  background: ABU_PANEL, border: `1.5px solid ${GARIS}`, borderRadius: 8, overflow: 'hidden',
}

const sBarisSiswa: React.CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.65rem 0.9rem',
  background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit', letterSpacing: 'inherit',
}

const sAvatar: React.CSSProperties = {
  width: 32, height: 32, borderRadius: '50%', background: WARNA_AVATAR, color: '#fff', flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.86rem', letterSpacing: 0,
}

const sBarisJudul: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem',
  fontSize: '0.78rem', fontWeight: 500, color: NAVY, marginBottom: '0.6rem',
}

const sKartu: React.CSSProperties = {
  background: '#fff', border: '1px solid #EEF0F3', borderRadius: 10, boxShadow: '0 1px 6px rgba(26,44,78,0.12)',
}

// Padding + margin negatif supaya bayangan kartu tidak terpotong gulirannya
const sDaftarKartu: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: '0.6rem', overflowY: 'auto', padding: 4, margin: -4,
}

const sCatatanKecil: React.CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 6, marginTop: '0.85rem', fontSize: '0.72rem', color: TEKS_REDUP, lineHeight: 1.45,
}

const sTanya: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem 1rem',
  background: '#F6F8FB', border: '1.5px solid #E2E5EA', borderRadius: 10, padding: '0.75rem 0.9rem', marginBottom: '1rem',
}

const sTeksTanya: React.CSSProperties = { display: 'block', fontSize: '0.84rem', fontWeight: 600, color: NAVY, lineHeight: 1.4 }

const sBtnJawab: React.CSSProperties = {
  minWidth: 70, height: 32, padding: '0 0.9rem', borderRadius: 7, border: `1.5px solid ${GARIS}`, background: '#fff', color: NAVY,
  fontSize: '0.8rem', fontWeight: 700, fontFamily: 'inherit', letterSpacing: 'inherit', cursor: 'pointer',
  transition: 'background-color 160ms ease, color 160ms ease, border-color 160ms ease',
}

const sPilihTahun: React.CSSProperties = {
  appearance: 'none', width: '100%', height: 38, padding: '0 2.2rem 0 0.75rem', background: '#fff', border: '1.5px solid #E2E5EA',
  borderRadius: 8, boxShadow: '0 2px 6px rgba(26,44,78,0.10)', fontSize: '0.82rem', fontWeight: 600, fontFamily: 'inherit',
  letterSpacing: 'inherit', color: TEKS_REDUP, cursor: 'pointer',
}

const sDaftarTahun: React.CSSProperties = {
  border: '1.5px solid #E2E5EA', borderRadius: 10, background: '#fff', overflow: 'hidden', marginBottom: '0.7rem',
}

const sKepalaTahun: React.CSSProperties = {
  flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, minHeight: 46, padding: '0.5rem 0.9rem',
  background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', letterSpacing: 'inherit', textAlign: 'left',
}

const sBtnSilang: React.CSSProperties = {
  width: 28, height: 28, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: '#fff', border: '1px solid #D5D9DF', borderRadius: 6, color: '#475569', cursor: 'pointer',
}

const sBtnKecil: React.CSSProperties = {
  height: 28, padding: '0 0.75rem', borderRadius: 6, background: '#fff', border: '1.5px solid #BABFC9', color: NAVY,
  fontSize: '0.72rem', fontWeight: 700, fontFamily: 'inherit', letterSpacing: 'inherit', cursor: 'pointer',
}

// Setinggi pilihan tahun ajaran yang menggantikannya, supaya modal tidak bergeser
const sBtnTambah: React.CSSProperties = {
  width: '100%', height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 8,
  background: '#fff', border: '1.5px dashed #94A3B8', color: NAVY, fontSize: '0.8rem', fontWeight: 600,
  fontFamily: 'inherit', letterSpacing: 'inherit', cursor: 'pointer',
}

const sBtnTautan: React.CSSProperties = {
  background: 'none', border: 'none', padding: '2px 0', color: '#2F5E9E', fontSize: '0.74rem', fontWeight: 700,
  fontFamily: 'inherit', letterSpacing: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap',
}

const sCentang: React.CSSProperties = {
  width: 20, height: 20, margin: 0, accentColor: NAVY, flexShrink: 0, cursor: 'pointer',
}

const sLencana: React.CSSProperties = {
  fontSize: '0.62rem', fontWeight: 700, borderRadius: 20, padding: '1px 7px', whiteSpace: 'nowrap',
}

const sCatatanKosong: React.CSSProperties = {
  ...sPanel, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
  padding: '1.3rem 1rem 1.4rem', color: '#AEB4BE', fontSize: '0.8rem', textAlign: 'center', lineHeight: 1.5,
}

const sBtnDasar: React.CSSProperties = {
  minWidth: 104, height: 34, padding: '0 1.1rem', borderRadius: 7, fontWeight: 700, fontSize: '0.82rem',
  fontFamily: 'inherit', letterSpacing: 'inherit', boxShadow: '0 2px 4px rgba(26,44,78,0.12)',
}

const sBtnBatal: React.CSSProperties = {
  ...sBtnDasar, background: '#fff', color: NAVY, border: '1.5px solid #BABFC9', cursor: 'pointer',
}

const sBtnSimpan: React.CSSProperties = {
  ...sBtnDasar, background: NAVY, color: '#fff', border: 'none',
}
