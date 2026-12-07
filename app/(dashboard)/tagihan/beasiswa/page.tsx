'use client'

import { useState, useEffect, useCallback, useRef, CSSProperties, ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Award, Scissors, X, Plus, Eye, Pencil, Trash2, ChevronDown, Users, AlertTriangle, Bell, Search } from 'lucide-react'
import Image from 'next/image'
import { supabase } from '@/lib/supabase'
import { polaIlike } from '@/lib/polaCari'
import { ambilSemua, ambilPerPotong } from '@/lib/ambilSemua'
import { galatBesaran } from '@/lib/besaranPotongan'
import {
  bulanDari, bulanWIB, daftarBulan, hariMenuju, labelMasa, mulaiDariPilihan, pilihanBulanWIB, pilihanDari, sampaiDariPilihan, statusMasa,
  type StatusMasa,
} from '@/lib/masaPotongan'
import type { SaringPotongan } from '@/lib/potonganSebelumnya'
import { ModalPotonganSebelumnya } from '@/components/ModalPotonganSebelumnya'
import { SkeletonBeasiswa } from '@/components/skeleton/SkeletonTagihan'

// ── Types ────────────────────────────────────────────────────────────────────

interface KomponenItem   { id: string; nama: string; warna: string }
interface KelasItem      { id: string; nama: string; jenjang: string; warna: string | null }
interface SiswaResult    { id: string; nama: string; kelas_id: string; kelas_nama: string; kelas_jenjang: string; kelas_warna: string | null }

interface ProgramItem {
  id: string; nama: string; keterangan: string | null
  jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
  jumlah_komponen: number; jumlah_penerima: number; jumlah_segera_berakhir: number
}

interface AssignRow { siswa_id: string; nama: string; kelas_nama: string; kelas_warna: string | null; berlaku_sampai: string }

// Satu baris = satu siswa (id = beasiswa_siswa.id). Sejak 20 Okt 2026 tiap siswa punya baris
// `beasiswa` jenis override sendiri; data lama bisa masih berbagi beasiswa_id dengan siswa lain.
interface PotonganRow {
  id: string; beasiswa_id: string; siswa_id: string
  siswa_nama: string; inisial: string; kelas_nama: string; kelas_warna: string | null
  alasan: string | null; jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
  komponen_ids: string[]
  /** Rentang bulan tagihan yang dipotong (lib/masaPotongan) */
  berlaku_mulai: string | null; berlaku_sampai: string | null; status: StatusMasa
}

interface PenerimaRow {
  id: string; beasiswa_id: string; program_nama: string
  siswa_id: string; siswa_nama: string; inisial: string
  kelas_nama: string; kelas_warna: string | null
  jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
  berlaku_sampai: string | null; status: StatusMasa
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const getInisial = (nama: string) => {
  const p = nama.trim().split(' ').filter(Boolean)
  return p.length >= 2 ? (p[0][0] + p[1][0]).toUpperCase() : nama.slice(0, 2).toUpperCase()
}

/** Status penerima Program Beasiswa: tanpa bulan mulai (lib/masaPotongan) */
const getStatus = (tgl: string | null): StatusMasa => statusMasa({ berlaku_mulai: null, berlaku_sampai: tgl }, new Date())

const labelSisaHari = (tgl: string): string => {
  const hari = hariMenuju(tgl, new Date())
  return hari === 0 ? 'Berakhir hari ini' : `${hari} hari lagi`
}

const LABEL_STATUS: Record<StatusMasa, string> = {
  akan_datang: 'Akan datang', aktif: 'Aktif', segera_berakhir: 'Segera berakhir', berakhir: 'Berakhir',
}

/** Pilihan bulan tagihan di form Potongan personal; nilai yang sudah tersimpan selalu ikut */
function pilihanBulan(ta: { mulai: string; selesai: string } | null, ...tersimpan: string[]): { nilai: string; label: string }[] {
  const kini  = bulanWIB(new Date())
  const geser = (n: number) => { const d = new Date(Date.UTC(kini.tahun, kini.bulan - 1 + n, 1)); return { bulan: d.getUTCMonth() + 1, tahun: d.getUTCFullYear() } }
  const ada   = tersimpan.filter(Boolean).map(v => bulanDari(`${v}-01`))
  const urut  = (b: { bulan: number; tahun: number }) => b.tahun * 12 + b.bulan
  const semua = [...(ta ? [bulanDari(ta.mulai), bulanDari(ta.selesai)] : [geser(-12), geser(12)]), ...ada]
  return daftarBulan(semua.reduce((a, b) => (urut(b) < urut(a) ? b : a)), semua.reduce((a, b) => (urut(b) > urut(a) ? b : a)))
}

const fRp = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n)

const fTgl = (d: string) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

// ── Page ─────────────────────────────────────────────────────────────────────

export default function BeasiswaPage() {
  const router = useRouter()

  const [loading,     setLoading]     = useState(true)
  const [sekolahId,   setSekolahId]   = useState('')
  const [activeTab,   setActiveTab]   = useState<'program' | 'potongan'>('program')
  const [komponenList, setKomponenList] = useState<KomponenItem[]>([])
  const [kelasList,    setKelasList]    = useState<KelasItem[]>([])

  // Program Beasiswa states
  const [programList,  setProgramList]  = useState<ProgramItem[]>([])
  const [showForm,     setShowForm]     = useState(false)
  const [formClosing,  setFormClosing]  = useState(false)
  const [formSaving,   setFormSaving]   = useState(false)
  const [fNama,        setFNama]        = useState('')
  const [fKet,         setFKet]         = useState('')
  const [fKomponen,    setFKomponen]    = useState<Set<string>>(new Set())
  const [fJenis,       setFJenis]       = useState<'persen' | 'nominal'>('persen')
  const [fBesaran,     setFBesaran]     = useState('')

  // Assign modal states
  const [assignProg,   setAssignProg]   = useState<ProgramItem | null>(null)
  const [assignJenjang, setAssignJenjang] = useState('')
  const [assignSearch, setAssignSearch] = useState('')
  const [assignResults, setAssignResults] = useState<SiswaResult[]>([])
  const [assignRows,   setAssignRows]   = useState<AssignRow[]>([])
  const [assignGlobal, setAssignGlobal] = useState('')
  const [assignSaving, setAssignSaving] = useState(false)

  // Detail modals
  const [detailProg,   setDetailProg]   = useState<ProgramItem | null>(null)
  const [detailPot,    setDetailPot]    = useState<PotonganRow | null>(null)

  // Penerima aksi states
  const [detailPenerima,       setDetailPenerima]       = useState<PenerimaRow | null>(null)
  const [editPenerima,         setEditPenerima]         = useState<PenerimaRow | null>(null)
  const [editPenerimaTgl,      setEditPenerimaTgl]      = useState('')
  const [editPenerimaSaving,   setEditPenerimaSaving]   = useState(false)
  const [deletePenerima,       setDeletePenerima]       = useState<PenerimaRow | null>(null)
  const [deletePenerimaLoading, setDeletePenerimaLoading] = useState(false)

  // Potongan aksi states
  const [editPot,        setEditPot]        = useState<PotonganRow | null>(null)
  const [editPotAlasan,  setEditPotAlasan]  = useState('')
  const [editPotJenis,   setEditPotJenis]   = useState<'persen' | 'nominal'>('persen')
  const [editPotBesaran, setEditPotBesaran] = useState('')
  // 'YYYY-MM'; '' = sejak awal / tanpa batas
  const [editPotMulai,   setEditPotMulai]   = useState('')
  const [editPotSampai,  setEditPotSampai]  = useState('')
  const [editPotKomponen, setEditPotKomponen] = useState<Set<string>>(new Set())
  const [editPotSaving,  setEditPotSaving]  = useState(false)
  const [deletePot,      setDeletePot]      = useState<PotonganRow | null>(null)
  const [deletePotLoading, setDeletePotLoading] = useState(false)
  const [potError,       setPotError]       = useState('')

  // Penerima beasiswa states
  const [penerimaList,   setPenerimaList]   = useState<PenerimaRow[]>([])
  const [penerimaFilter, setPenerimaFilter] = useState('Semua')
  const [penerimaSearch, setPenerimaSearch] = useState('')

  // Edit/delete program states
  const [editProg,     setEditProg]     = useState<ProgramItem | null>(null)
  const [editNama,     setEditNama]     = useState('')
  const [editKet,      setEditKet]      = useState('')
  const [editJenis,    setEditJenis]    = useState<'persen' | 'nominal'>('persen')
  const [editBesaran,  setEditBesaran]  = useState('')
  const [editKomponen, setEditKomponen] = useState<Set<string>>(new Set())
  const [editSaving,   setEditSaving]   = useState(false)
  const [deleteProg,   setDeleteProg]   = useState<ProgramItem | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  // Potongan Personal states
  const [potonganList, setPotonganList] = useState<PotonganRow[]>([])
  const [ptShowForm,   setPtShowForm]   = useState(false)
  const [ptClosing,    setPtClosing]    = useState(false)
  const [ptSaving,     setPtSaving]     = useState(false)
  const [ptJenjang,    setPtJenjang]    = useState('')
  const [ptSearch,     setPtSearch]     = useState('')
  const [ptResults,    setPtResults]    = useState<SiswaResult[]>([])
  const [ptRows,       setPtRows]       = useState<{ siswa: SiswaResult; berlaku_sampai: string }[]>([])
  const [ptAlasan,     setPtAlasan]     = useState('')
  const [ptKomponen,   setPtKomponen]   = useState<Set<string>>(new Set())
  const [ptJenis,      setPtJenis]      = useState<'persen' | 'nominal'>('persen')
  const [ptBesaran,    setPtBesaran]    = useState('')
  // Rentang bulan tagihan untuk semua siswa di form; 'YYYY-MM', '' = sejak awal / tanpa batas
  const [ptMulai,      setPtMulai]      = useState(() => pilihanBulanWIB(new Date()))
  const [ptSampai,     setPtSampai]     = useState('')
  // Tahun ajaran aktif — rentang pilihan bulan
  const [taAktif,      setTaAktif]      = useState<{ mulai: string; selesai: string } | null>(null)
  const [ptFilter,     setPtFilter]     = useState('Semua')
  const [ptSearchQ,    setPtSearchQ]    = useState('')
  const [ptError,      setPtError]      = useState('')

  // Daftar tagihan bulan sebelumnya yang bisa ikut dipotong — tampil sesudah potongan
  // disimpan (kalau ada), atau lewat tombolnya untuk potongan yang sudah lama tersimpan
  const [potongLama, setPotongLama] = useState<{ urutan: number; saring: SaringPotongan; otomatis: boolean } | null>(null)
  // Urutan baru = diperiksa dari awal, juga kalau pemeriksaan sebelumnya masih berjalan tanpa tampilan
  const bukaPotongLama = (saring: SaringPotongan, otomatis: boolean) =>
    setPotongLama(prev => ({ urutan: (prev?.urutan ?? 0) + 1, saring, otomatis }))

  const assignTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const ptTimer     = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── Load ─────────────────────────────────────────────────────────────────

  const loadProgram = useCallback(async (sid: string) => {
    const { data } = await supabase
      .from('beasiswa')
      .select('id, nama, keterangan, jenis_potongan, persen, nominal, beasiswa_komponen(komponen_id), beasiswa_siswa(id, berlaku_sampai)')
      .eq('sekolah_id', sid).eq('jenis', 'beasiswa')
      .order('created_at', { ascending: false }).limit(100)

    type Raw = {
      id: string; nama: string; keterangan: string | null
      jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
      beasiswa_komponen: { komponen_id: string }[]
      beasiswa_siswa: { id: string; berlaku_sampai: string | null }[]
    }
    setProgramList(((data ?? []) as Raw[]).map(r => ({
      id: r.id, nama: r.nama, keterangan: r.keterangan,
      jenis_potongan: r.jenis_potongan, persen: r.persen, nominal: r.nominal,
      jumlah_komponen: r.beasiswa_komponen.length,
      jumlah_penerima: r.beasiswa_siswa.length,
      jumlah_segera_berakhir: r.beasiswa_siswa.filter(s => s.berlaku_sampai && getStatus(s.berlaku_sampai) === 'segera_berakhir').length,
    })))
  }, [])

  const loadPotongan = useCallback(async (sid: string) => {
    // Satu potongan per siswa, jadi jumlahnya bisa ratusan: dibaca per halaman dan
    // daftar id-nya dipecah supaya URL .in() tidak kepanjangan
    type OvRaw = {
      id: string; keterangan: string | null; jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null
      beasiswa_komponen: { komponen_id: string }[]
    }
    const { data: overrides } = await ambilSemua<OvRaw>((dari, sampai) => supabase
      .from('beasiswa').select('id, keterangan, jenis_potongan, persen, nominal, beasiswa_komponen(komponen_id)')
      .eq('sekolah_id', sid).eq('jenis', 'override')
      .order('id').range(dari, sampai))
    if (overrides.length === 0) { setPotonganList([]); return }

    const ovMap = new Map(overrides.map(o => [o.id, o]))

    type RawRow = {
      id: string; beasiswa_id: string; berlaku_mulai: string | null; berlaku_sampai: string | null
      siswa: { id: string; nama: string; kelas: { nama: string; jenjang: string; warna: string | null } | null } | null
    }
    const { data: rows } = await ambilPerPotong<RawRow>(overrides.map(o => o.id), (ids, dari, sampai) => supabase
      .from('beasiswa_siswa')
      .select('id, beasiswa_id, berlaku_mulai, berlaku_sampai, siswa:siswa_id(id, nama, kelas:kelas_id(nama, jenjang, warna))')
      .in('beasiswa_id', ids)
      .order('id').range(dari, sampai))

    setPotonganList(rows.filter(r => r.siswa).map(r => {
      const ov = ovMap.get(r.beasiswa_id)!
      return {
        id: r.id, beasiswa_id: r.beasiswa_id, siswa_id: r.siswa!.id,
        siswa_nama: r.siswa!.nama, inisial: getInisial(r.siswa!.nama),
        kelas_nama: r.siswa!.kelas?.nama ?? '—', kelas_warna: r.siswa!.kelas?.warna ?? null,
        alasan: ov.keterangan, jenis_potongan: ov.jenis_potongan, persen: ov.persen, nominal: ov.nominal,
        komponen_ids: ov.beasiswa_komponen.map(bk => bk.komponen_id),
        berlaku_mulai: r.berlaku_mulai, berlaku_sampai: r.berlaku_sampai, status: statusMasa(r, new Date()),
      }
    }))
  }, [])

  const loadPenerima = useCallback(async (sid: string) => {
    const { data: programs } = await supabase
      .from('beasiswa')
      .select('id, nama, jenis_potongan, persen, nominal')
      .eq('sekolah_id', sid).eq('jenis', 'beasiswa').limit(100)

    if (!programs || programs.length === 0) { setPenerimaList([]); return }

    type ProgRaw = { id: string; nama: string; jenis_potongan: 'persen' | 'nominal'; persen: number | null; nominal: number | null }
    const progMap = new Map((programs as ProgRaw[]).map(p => [p.id, p]))
    const progIds = (programs as ProgRaw[]).map(p => p.id)

    const { data: rows } = await supabase
      .from('beasiswa_siswa')
      .select('id, beasiswa_id, berlaku_sampai, siswa:siswa_id(id, nama, kelas:kelas_id(nama, warna))')
      .in('beasiswa_id', progIds).limit(500)

    type RawRow = {
      id: string; beasiswa_id: string; berlaku_sampai: string | null
      siswa: { id: string; nama: string; kelas: { nama: string; warna: string | null } | null } | null
    }
    setPenerimaList(((rows ?? []) as RawRow[]).filter(r => r.siswa).map(r => {
      const prog = progMap.get(r.beasiswa_id)!
      return {
        id: r.id, beasiswa_id: r.beasiswa_id, program_nama: prog.nama,
        siswa_id: r.siswa!.id, siswa_nama: r.siswa!.nama, inisial: getInisial(r.siswa!.nama),
        kelas_nama: r.siswa!.kelas?.nama ?? '—', kelas_warna: r.siswa!.kelas?.warna ?? null,
        jenis_potongan: prog.jenis_potongan, persen: prog.persen, nominal: prog.nominal,
        berlaku_sampai: r.berlaku_sampai, status: getStatus(r.berlaku_sampai),
      }
    }))
  }, [])

  useEffect(() => {
    ;(async () => {
      const { data: pData } = await supabase.from('pengaturan').select('setup_steps').maybeSingle()
      const steps = (pData as { setup_steps?: Record<string, boolean> } | null)?.setup_steps ?? {}
      if (!steps['import_siswa']) { router.replace('/dashboard'); return }

      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.replace('/'); return }

      const { data: prof } = await supabase.from('profiles').select('sekolah_id').eq('id', user.id).single()
      const sid = (prof as { sekolah_id: string } | null)?.sekolah_id ?? ''
      if (!sid) return
      setSekolahId(sid)

      const [{ data: komps }, { data: kelas }, { data: ta }] = await Promise.all([
        supabase.from('komponen_tagihan').select('id, nama, kelas_warna').eq('sekolah_id', sid).order('nama').limit(100),
        supabase.from('kelas').select('id, nama, jenjang, warna').eq('sekolah_id', sid).order('jenjang').limit(100),
        supabase.from('tahun_ajaran').select('tanggal_mulai, tanggal_selesai').eq('sekolah_id', sid).eq('is_aktif', true).limit(1).maybeSingle(),
      ])
      const taRow = ta as { tanggal_mulai: string; tanggal_selesai: string } | null
      if (taRow) setTaAktif({ mulai: `${pilihanBulanWIB(new Date(taRow.tanggal_mulai))}-01`, selesai: `${pilihanBulanWIB(new Date(taRow.tanggal_selesai))}-01` })
      const kompArr = ((komps ?? []) as Array<{ id: string; nama: string; kelas_warna: string | null }>)
        .map(k => ({ id: k.id, nama: k.nama, warna: k.kelas_warna ?? '#1A2C4E' }))
      setKomponenList(kompArr)
      setFKomponen(new Set(kompArr.map(k => k.id)))
      setKelasList((kelas ?? []) as KelasItem[])

      await Promise.all([loadProgram(sid), loadPotongan(sid), loadPenerima(sid)])
      setLoading(false)
    })()
  }, [router, loadProgram, loadPotongan, loadPenerima])

  // ── Search siswa ──────────────────────────────────────────────────────────

  const doSearch = useCallback(async (q: string, jenjang: string, sid: string, setter: (r: SiswaResult[]) => void) => {
    if (!q) { setter([]); return }
    const { data } = await supabase
      .from('siswa')
      .select('id, nama, kelas:kelas_id(id, nama, jenjang, warna)')
      .eq('sekolah_id', sid).ilike('nama', polaIlike(q)).limit(20)

    type RS = { id: string; nama: string; kelas: { id: string; nama: string; jenjang: string; warna: string | null } | null }
    setter(((data ?? []) as RS[])
      .filter(s => s.kelas && (!jenjang || s.kelas.jenjang === jenjang))
      .map(s => ({ id: s.id, nama: s.nama, kelas_id: s.kelas!.id, kelas_nama: s.kelas!.nama, kelas_jenjang: s.kelas!.jenjang, kelas_warna: s.kelas!.warna })))
  }, [])

  // ── Program handlers ──────────────────────────────────────────────────────

  const openForm = () => { setFormClosing(false); setShowForm(true) }
  const closeForm = () => {
    setFormClosing(true)
    setTimeout(() => {
      setShowForm(false); setFormClosing(false)
      setFNama(''); setFKet(''); setFJenis('persen'); setFBesaran('')
      setFKomponen(new Set(komponenList.map(k => k.id)))
    }, 320)
  }

  const saveProgram = async () => {
    if (!fNama.trim() || galatBesaran(fJenis, fBesaran)) return
    setFormSaving(true)
    try {
      const { data: prog, error } = await supabase.from('beasiswa').insert({
        sekolah_id: sekolahId, jenis: 'beasiswa', nama: fNama.trim(),
        keterangan: fKet.trim() || null, jenis_potongan: fJenis,
        persen: fJenis === 'persen' ? Number(fBesaran) : null,
        nominal: fJenis === 'nominal' ? Number(fBesaran) : null,
      }).select('id').single()
      if (error || !prog) throw error
      if (fKomponen.size > 0)
        await supabase.from('beasiswa_komponen').insert([...fKomponen].map(kid => ({ beasiswa_id: prog.id, komponen_id: kid })))
      await Promise.all([loadProgram(sekolahId), loadPenerima(sekolahId)])
      closeForm()
    } finally { setFormSaving(false) }
  }

  const openEditProg = async (p: ProgramItem) => {
    setEditNama(p.nama)
    setEditKet(p.keterangan ?? '')
    setEditJenis(p.jenis_potongan)
    setEditBesaran(p.jenis_potongan === 'persen' ? String(p.persen ?? 0) : String(p.nominal ?? 0))
    const { data } = await supabase.from('beasiswa_komponen').select('komponen_id').eq('beasiswa_id', p.id)
    setEditKomponen(new Set(((data ?? []) as { komponen_id: string }[]).map(r => r.komponen_id)))
    setEditProg(p)
  }

  const triggerRecalculate = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    fetch('/api/recalculate-tagihan', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session?.access_token ?? ''}` },
    }).catch(() => {})
  }

  const saveEditProg = async () => {
    if (!editProg || !editNama.trim() || galatBesaran(editJenis, editBesaran)) return
    setEditSaving(true)
    try {
      const newJenis   = editJenis
      const newPersen  = editJenis === 'persen'  ? Number(editBesaran) : null
      const newNominal = editJenis === 'nominal' ? Number(editBesaran) : null
      const newNama    = editNama.trim()

      await supabase.from('beasiswa').update({
        nama: newNama, keterangan: editKet.trim() || null,
        jenis_potongan: newJenis, persen: newPersen, nominal: newNominal,
      }).eq('id', editProg.id)
      await supabase.from('beasiswa_komponen').delete().eq('beasiswa_id', editProg.id)
      if (editKomponen.size > 0)
        await supabase.from('beasiswa_komponen').insert([...editKomponen].map(kid => ({ beasiswa_id: editProg!.id, komponen_id: kid })))

      // Update penerimaList langsung tanpa refetch
      setPenerimaList(prev => prev.map(r =>
        r.beasiswa_id === editProg!.id
          ? { ...r, program_nama: newNama, jenis_potongan: newJenis, persen: newPersen, nominal: newNominal }
          : r
      ))

      await loadProgram(sekolahId)
      setEditProg(null)
      triggerRecalculate()
    } finally { setEditSaving(false) }
  }

  const confirmDeleteProg = async () => {
    if (!deleteProg) return
    setDeleteLoading(true)
    try {
      await supabase.from('beasiswa_komponen').delete().eq('beasiswa_id', deleteProg.id)
      await supabase.from('beasiswa_siswa').delete().eq('beasiswa_id', deleteProg.id)
      await supabase.from('beasiswa').delete().eq('id', deleteProg.id)
      await loadProgram(sekolahId)
      setDeleteProg(null)
      triggerRecalculate()
    } finally { setDeleteLoading(false) }
  }

  // ── Penerima aksi handlers ───────────────────────────────────────────────

  /** Sesudah penerima program disimpan: komponennya dibaca dari programnya */
  const tawarkanPotongProgram = async (beasiswaId: string, siswaIds: string[]) => {
    const { data, error } = await supabase.from('beasiswa_komponen').select('komponen_id').eq('beasiswa_id', beasiswaId).limit(200)
    const komponenIds = ((data ?? []) as { komponen_id: string }[]).map(k => k.komponen_id)
    // Gagal dibaca: periksa semua potongan siswanya, bukan dilewati diam-diam
    bukaPotongLama({ siswa_ids: siswaIds, ...(error ? {} : { komponen_ids: komponenIds }) }, true)
  }

  const openEditPenerima = (r: PenerimaRow) => {
    setEditPenerimaTgl(r.berlaku_sampai ?? '')
    setEditPenerima(r)
  }

  const saveEditPenerima = async () => {
    if (!editPenerima) return
    setEditPenerimaSaving(true)
    try {
      await supabase.from('beasiswa_siswa').update({ berlaku_sampai: editPenerimaTgl || null }).eq('id', editPenerima.id)
      await Promise.all([loadProgram(sekolahId), loadPenerima(sekolahId)])
      setEditPenerima(null)
      await tawarkanPotongProgram(editPenerima.beasiswa_id, [editPenerima.siswa_id])
    } finally { setEditPenerimaSaving(false) }
  }

  const confirmDeletePenerima = async () => {
    if (!deletePenerima) return
    setDeletePenerimaLoading(true)
    try {
      await supabase.from('beasiswa_siswa').delete().eq('id', deletePenerima.id)
      await Promise.all([loadProgram(sekolahId), loadPenerima(sekolahId)])
      setDeletePenerima(null)
      triggerRecalculate()
    } finally { setDeletePenerimaLoading(false) }
  }

  // ── Potongan aksi handlers ────────────────────────────────────────────────

  /** Hapus baris `beasiswa` potongan beserta komponennya — hanya untuk potongan yang tidak lagi dipakai siswa mana pun */
  const hapusPotongan = async (beasiswaId: string) => {
    await supabase.from('beasiswa_komponen').delete().eq('beasiswa_id', beasiswaId)
    await supabase.from('beasiswa').delete().eq('id', beasiswaId)
  }

  /** Apakah siswa lain (selain baris beasiswa_siswa `kecualiId`) masih memakai potongan ini — data sebelum 20 Okt 2026 */
  const dipakaiSiswaLain = async (beasiswaId: string, kecualiId: string): Promise<boolean> => {
    const { count, error } = await supabase.from('beasiswa_siswa')
      .select('id', { count: 'exact', head: true })
      .eq('beasiswa_id', beasiswaId).neq('id', kecualiId)
    if (error) throw new Error('Gagal memeriksa pemakai potongan ini.')
    return (count ?? 0) > 0
  }

  const openEditPot = (r: PotonganRow) => {
    setEditPotAlasan(r.alasan ?? '')
    setEditPotJenis(r.jenis_potongan)
    setEditPotBesaran(r.jenis_potongan === 'persen' ? String(r.persen ?? 0) : String(r.nominal ?? 0))
    setEditPotMulai(pilihanDari(r.berlaku_mulai))
    setEditPotSampai(pilihanDari(r.berlaku_sampai))
    setEditPotKomponen(new Set(r.komponen_ids))
    setPotError('')
    setEditPot(r)
  }

  const saveEditPot = async () => {
    if (!editPot || galatBesaran(editPotJenis, editPotBesaran) || editPotKomponen.size === 0) return
    if (editPotMulai && editPotSampai && editPotMulai > editPotSampai) { setPotError('Bulan mulai tidak boleh sesudah bulan terakhir.'); return }
    setEditPotSaving(true)
    setPotError('')
    // Bulan yang tidak diganti mempertahankan tanggal aslinya (data lama bisa bertanggal di tengah bulan)
    const masa = {
      berlaku_mulai:  editPotMulai  === pilihanDari(editPot.berlaku_mulai)  ? editPot.berlaku_mulai  : mulaiDariPilihan(editPotMulai),
      berlaku_sampai: editPotSampai === pilihanDari(editPot.berlaku_sampai) ? editPot.berlaku_sampai : sampaiDariPilihan(editPotSampai),
    }
    const isian = {
      keterangan:     editPotAlasan.trim() || null,
      jenis_potongan: editPotJenis,
      persen:         editPotJenis === 'persen'  ? Number(editPotBesaran) : null,
      nominal:        editPotJenis === 'nominal' ? Number(editPotBesaran) : null,
    }
    let potonganBaru: string | null = null
    try {
      // Potongan lama yang masih dipakai siswa lain tidak diubah: siswa ini dipindah ke
      // potongannya sendiri, supaya perubahan nominal tidak ikut ke siswa lain
      const pisah      = await dipakaiSiswaLain(editPot.beasiswa_id, editPot.id)
      let beasiswaId   = editPot.beasiswa_id
      if (pisah) {
        const { data: baru, error } = await supabase.from('beasiswa')
          .insert({ sekolah_id: sekolahId, jenis: 'override', ...isian }).select('id').single()
        if (error || !baru) throw new Error('Gagal memisahkan potongan siswa ini.')
        beasiswaId = potonganBaru = (baru as { id: string }).id
      } else {
        const { error } = await supabase.from('beasiswa').update(isian).eq('id', beasiswaId)
        if (error) throw new Error('Gagal menyimpan besaran potongan.')
      }

      // Komponen diubah per selisih; potongan pisahan mulai tanpa komponen
      const lama     = pisah ? new Set<string>() : new Set(editPot.komponen_ids)
      const dilepas  = [...lama].filter(id => !editPotKomponen.has(id))
      const ditambah = [...editPotKomponen].filter(id => !lama.has(id))
      if (ditambah.length > 0) {
        const { error } = await supabase.from('beasiswa_komponen')
          .insert(ditambah.map(kid => ({ beasiswa_id: beasiswaId, komponen_id: kid })))
        if (error) throw new Error('Gagal menyimpan komponen yang dipotong.')
      }
      if (dilepas.length > 0) {
        const { error } = await supabase.from('beasiswa_komponen')
          .delete().eq('beasiswa_id', beasiswaId).in('komponen_id', dilepas)
        if (error) throw new Error('Gagal melepas komponen yang tidak lagi dipotong.')
      }

      const { error: eSiswa } = await supabase.from('beasiswa_siswa')
        .update({ beasiswa_id: beasiswaId, ...masa }).eq('id', editPot.id)
      if (eSiswa) throw new Error('Gagal menyimpan potongan siswa ini.')
      potonganBaru = null

      await loadPotongan(sekolahId)
      setEditPot(null)
      triggerRecalculate()
      bukaPotongLama({ siswa_ids: [editPot.siswa_id], komponen_ids: [...editPotKomponen] }, true)
    } catch (err) {
      // Potongan pisahan yang belum sempat dipakai siswa ini dibuang lagi
      if (potonganBaru) await hapusPotongan(potonganBaru)
      setPotError((err as Error).message)
    } finally { setEditPotSaving(false) }
  }

  const confirmDeletePot = async () => {
    if (!deletePot) return
    setDeletePotLoading(true)
    setPotError('')
    try {
      // Yang dihapus hanya siswa ini; potongannya ikut dihapus kalau tidak ada siswa lain yang memakainya
      const { error } = await supabase.from('beasiswa_siswa').delete().eq('id', deletePot.id)
      if (error) throw new Error('Gagal menghapus potongan siswa ini.')
      try {
        if (!(await dipakaiSiswaLain(deletePot.beasiswa_id, deletePot.id))) await hapusPotongan(deletePot.beasiswa_id)
      } catch {
        // Potongan tanpa siswa tidak tampil dan tidak berlaku, jadi gagal membersihkannya tidak menggagalkan penghapusan
      }
      await loadPotongan(sekolahId)
      setDeletePot(null)
      triggerRecalculate()
    } catch (err) {
      setPotError((err as Error).message)
    } finally { setDeletePotLoading(false) }
  }

  // ── Assign handlers ───────────────────────────────────────────────────────

  const uniqueJenjang = [...new Set(kelasList.map(k => k.jenjang).filter(Boolean))]

  const openAssign = (p: ProgramItem) => {
    setAssignProg(p); setAssignJenjang(uniqueJenjang[0] ?? '')
    setAssignSearch(''); setAssignResults([]); setAssignRows([]); setAssignGlobal('')
  }

  const handleAssignSearch = (q: string) => {
    setAssignSearch(q)
    if (assignTimer.current) clearTimeout(assignTimer.current)
    assignTimer.current = setTimeout(() => doSearch(q, assignJenjang, sekolahId, setAssignResults), 280)
  }

  const addToAssign = (s: SiswaResult) => {
    if (assignRows.find(r => r.siswa_id === s.id)) return
    setAssignRows(prev => [...prev, { siswa_id: s.id, nama: s.nama, kelas_nama: s.kelas_nama, kelas_warna: s.kelas_warna, berlaku_sampai: '' }])
    setAssignSearch(''); setAssignResults([])
  }

  const saveAssign = async () => {
    if (!assignProg || assignRows.length === 0) return
    setAssignSaving(true)
    try {
      await supabase.from('beasiswa_siswa').upsert(
        assignRows.map(r => ({ beasiswa_id: assignProg.id, siswa_id: r.siswa_id, berlaku_sampai: r.berlaku_sampai || null })),
        { onConflict: 'beasiswa_id,siswa_id' }
      )
      await Promise.all([loadProgram(sekolahId), loadPenerima(sekolahId)])
      setAssignProg(null)
      triggerRecalculate()
      await tawarkanPotongProgram(assignProg.id, assignRows.map(r => r.siswa_id))
    } finally { setAssignSaving(false) }
  }

  // ── Potongan handlers ─────────────────────────────────────────────────────

  const openPtForm = () => { setPtClosing(false); setPtShowForm(true) }
  const closePtForm = () => {
    setPtClosing(true)
    setTimeout(() => {
      setPtShowForm(false); setPtClosing(false)
      setPtJenjang(''); setPtSearch(''); setPtResults([]); setPtRows([])
      setPtAlasan(''); setPtJenis('persen'); setPtBesaran(''); setPtError('')
      setPtMulai(pilihanBulanWIB(new Date())); setPtSampai('')
      // Mulai kosong: potongan rupiah dikurangkan dari TIAP komponen yang tercentang, jadi
      // semua tercentang di awal mudah ikut memotong SPP dan komponen lain (1 Des 2026)
      setPtKomponen(new Set())
    }, 320)
  }

  const handlePtSearch = (q: string) => {
    setPtSearch(q)
    if (ptTimer.current) clearTimeout(ptTimer.current)
    ptTimer.current = setTimeout(() => doSearch(q, ptJenjang, sekolahId, setPtResults), 280)
  }

  const addToPt = (s: SiswaResult) => {
    if (ptRows.find(r => r.siswa.id === s.id)) return
    setPtRows(prev => [...prev, { siswa: s, berlaku_sampai: '' }])
    setPtSearch(''); setPtResults([])
  }

  // Tiap siswa mendapat potongannya sendiri (baris `beasiswa` + komponennya), walau dibuat
  // dari satu form. Dulu satu form = satu potongan bersama, sehingga mengedit atau menghapus
  // satu siswa ikut mengubah/menghapus siswa lain di form yang sama.
  const savePt = async () => {
    if (ptRows.length === 0 || ptKomponen.size === 0 || galatBesaran(ptJenis, ptBesaran)) return
    if (ptMulai && ptSampai && ptMulai > ptSampai) { setPtError('Bulan mulai tidak boleh sesudah bulan terakhir.'); return }
    setPtSaving(true)
    setPtError('')
    const masa = { berlaku_mulai: mulaiDariPilihan(ptMulai), berlaku_sampai: sampaiDariPilihan(ptSampai) }
    const isian = {
      sekolah_id: sekolahId, jenis: 'override', keterangan: ptAlasan.trim() || null,
      jenis_potongan: ptJenis,
      persen:  ptJenis === 'persen'  ? Number(ptBesaran) : null,
      nominal: ptJenis === 'nominal' ? Number(ptBesaran) : null,
    }
    const komponenIds = [...ptKomponen]

    const simpanSatu = async (r: { siswa: SiswaResult; berlaku_sampai: string }): Promise<boolean> => {
      const { data: pot, error } = await supabase.from('beasiswa').insert(isian).select('id').single()
      if (error || !pot) return false
      const potId = (pot as { id: string }).id
      const { error: eKomp } = await supabase.from('beasiswa_komponen')
        .insert(komponenIds.map(kid => ({ beasiswa_id: potId, komponen_id: kid })))
      const { error: eSiswa } = eKomp
        ? { error: eKomp }
        : await supabase.from('beasiswa_siswa').insert({ beasiswa_id: potId, siswa_id: r.siswa.id, ...masa })
      if (eKomp || eSiswa) { await hapusPotongan(potId); return false }
      return true
    }

    try {
      const hasil  = await Promise.all(ptRows.map(simpanSatu))
      const gagal  = ptRows.filter((_, i) => !hasil[i])
      const adaYangTersimpan = gagal.length < ptRows.length
      await loadPotongan(sekolahId)
      if (adaYangTersimpan) {
        triggerRecalculate()
        bukaPotongLama({ siswa_ids: ptRows.filter((_, i) => hasil[i]).map(r => r.siswa.id), komponen_ids: komponenIds }, true)
      }
      if (gagal.length === 0) { closePtForm(); return }
      // Yang berhasil sudah tampil di daftar; form hanya menyisakan siswa yang gagal untuk dicoba lagi
      setPtRows(gagal)
      setPtError(`Potongan untuk ${gagal.map(r => r.siswa.nama).join(', ')} gagal disimpan. Coba simpan lagi.`)
    } finally { setPtSaving(false) }
  }

  // ── Derived ───────────────────────────────────────────────────────────────

  const filteredPenerima = penerimaList.filter(r => {
    const fProg = penerimaFilter === 'Semua' || r.program_nama === penerimaFilter
    return fProg && (!penerimaSearch || r.siswa_nama.toLowerCase().includes(penerimaSearch.toLowerCase()))
  })

  const filteredPot = potonganList.filter(r => {
    const fs = ptFilter === 'Semua' || (ptFilter === 'Akan datang' && r.status === 'akan_datang') || (ptFilter === 'Aktif' && r.status === 'aktif') || (ptFilter === 'Segera berakhir' && r.status === 'segera_berakhir') || (ptFilter === 'Berakhir' && r.status === 'berakhir')
    return fs && (!ptSearchQ || r.siswa_nama.toLowerCase().includes(ptSearchQ.toLowerCase()))
  })

  // Komponen yang dipotong, untuk badge. Komponen terikat tahun ajaran, jadi nama yang sama
  // dari periode berbeda cukup tampil sekali.
  const komponenDipotong = (ids: string[]): KomponenItem[] => {
    const perNama = new Map<string, KomponenItem>()
    for (const id of ids) {
      const k = komponenList.find(x => x.id === id)
      if (k && !perNama.has(k.nama)) perNama.set(k.nama, k)
    }
    return [...perNama.values()]
  }

  const isProgram = activeTab === 'program'

  if (loading) return <SkeletonBeasiswa />

  return (
    <div className="dashboard-content">
      {potongLama && (
        <ModalPotonganSebelumnya key={potongLama.urutan} saring={potongLama.saring} otomatis={potongLama.otomatis} onTutup={() => setPotongLama(null)} />
      )}

      {/* Header — judul di kiri, tab di kanan */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', marginBottom: '2rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: 60, height: 60, background: '#1A2C4E', borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '2px 3px 10px rgba(18, 47, 102, 0.54)' }}>
            <Award size={28} color="#fff" />
          </div>
          <div>
            <h1 style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--navy-dark)', fontFamily: 'var(--font-dm-sans), sans-serif', margin: 0, lineHeight: 1.2 }}>Beasiswa & Potongan</h1>
            <p style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-muted)', margin: '0.2rem 0 0' }}>Kelola program beasiswa untuk siswa</p>
          </div>
        </div>

        {/* Tabs */}
        <div role="tablist" style={{ display: 'flex', gap: '1.4rem' }}>
          {(['program', 'potongan'] as const).map(tab => {
            const label  = tab === 'program' ? 'Program Beasiswa' : 'Potongan Personal'
            const Ikon   = tab === 'program' ? Award : Scissors
            const active = activeTab === tab
            return (
              <button key={tab} role="tab" aria-selected={active} onClick={() => setActiveTab(tab)} style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                height: 40, padding: '0 1rem', borderRadius: 8, cursor: 'pointer',
                fontFamily: 'inherit', fontSize: '0.85rem', fontWeight: 600, whiteSpace: 'nowrap',
                background: active ? '#1A2C4E' : 'transparent',
                color:      active ? '#fff' : '#1A2C4E',
                border:     `1px solid ${active ? '#1A2C4E' : '#304263'}`,
                boxShadow:  active ? '0 3px 6px rgba(18, 47, 102, 0.35)' : '0 2px 4px rgba(18, 47, 102, 0.12)',
                transition: 'background 0.15s, color 0.15s',
              }}>
                <Ikon size={18} strokeWidth={active ? 1.75 : 2.25} />
                {label}
              </button>
            )
          })}
        </div>
      </div>

      {/* ══ TAB: PROGRAM BEASISWA ══════════════════════════════════════════ */}
      {isProgram && (
        <>
          {/* Form slide — di luar card utama */}
          <div style={{ display: 'grid', gridTemplateRows: showForm && !formClosing ? '1fr' : '0fr', transition: 'grid-template-rows 0.32s cubic-bezier(0.4,0,0.2,1)' }}>
            <div style={{ overflow: 'hidden', paddingBottom: showForm && !formClosing ? '1.25rem' : 0, transition: 'padding-bottom 0.32s cubic-bezier(0.4,0,0.2,1)' }}>
              {showForm && (
                <div style={sCard}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
                    <div>
                      <label style={sLbl}>Nama program</label>
                      <input value={fNama} onChange={e => setFNama(e.target.value)} placeholder="Contoh: Beasiswa Tahfidz" style={sInp} />
                    </div>
                    <div>
                      <label style={sLbl}>Keterangan <span style={{ fontWeight: 400, color: '#94A3B8' }}>(Opsional)</span></label>
                      <input value={fKet} onChange={e => setFKet(e.target.value)} placeholder="Contoh: Untuk penghapal Quran" style={sInp} />
                    </div>
                  </div>
                  <div style={sDivider} />
                  <KomponenSelector label="Komponen yang dipotong" list={komponenList} selected={fKomponen} onChange={setFKomponen} />
                  <div style={sDivider} />
                  <JenisRow jenis={fJenis} besaran={fBesaran} onJenis={setFJenis} onBesaran={setFBesaran} />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
                    <button onClick={closeForm} style={sBtnYellow}>Batalkan Pembuatan <X size={15} /></button>
                    <button onClick={saveProgram} disabled={formSaving || !fNama.trim()} style={{ ...sBtnYellow, opacity: !fNama.trim() ? 0.6 : 1 }}>
                      {formSaving ? 'Menyimpan...' : <>Simpan &amp; Lanjutkan →</>}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Empty state */}
          {programList.length === 0 && !showForm && (
            <div style={{ ...sCard, minHeight: 340, display: 'flex', flexDirection: 'column' }}>
              <div style={{ position: 'absolute', top: '1rem', right: '1rem' }}>
                <button onClick={openForm} style={sBtnYellow}>Buat Beasiswa <Image src="/icons/IconEdit2.png" width={18} height={18} alt="edit" /></button>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 2rem', textAlign: 'center', marginBottom: -30 }}>
                <Award size={68} strokeWidth={0.9} color="#CBD5E1" style={{ marginBottom: '1rem' }} />
                <div style={{ fontWeight: 700, fontSize: '1.3rem', color: '#6F788A', marginBottom: '0.35rem' }}>Belum ada program beasiswa</div>
                <div style={{ fontSize: '1rem', color: '#94A3B8', maxWidth: 290, lineHeight: 1.6 }}>Buat program beasiswa lalu assign ke siswa yang berhak menerimanya</div>
              </div>
            </div>
          )}

          {/* Card utama: header + grid */}
          {programList.length > 0 && (
            <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden', boxShadow:'0 1px 3px rgba(0,0,0,0.07)' }}>
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', padding: '0.85rem 1.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <Image src="/icons/Folder.png" width={23} height={18} alt="" />
                  <span style={{ fontWeight: 700, fontSize: '1rem', color: '#1A2C4E' }}>{programList.length} program aktif</span>
                </div>
                {!showForm && (
                  <button onClick={openForm} style={{ marginLeft: 'auto', background: '#1A2C4E', color: '#fff', border: 'none', padding: '0.55rem 1.1rem', borderRadius: 8, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Plus size={14} /> Tambah Program Baru
                  </button>
                )}
              </div>
              {/* Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem', padding: '1.25rem' }}>
                {programList.map(p => (
                  <div key={p.id} style={{ background: '#ffffff', border: '1px solid #E2E8F0', borderRadius: 12, padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem',boxShadow:'0 2px 10px #3244736e' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#1A2C4E' }}>{p.nama}</div>
                        <div style={{ fontSize: '0.9rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                          <Award size={14} /> {p.jenis_potongan === 'persen' ? `${p.persen ?? 0}%` : fRp(p.nominal ?? 0)}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.3rem' }}>
                        <button onClick={() => setDetailProg(p)} style={sIcon}><Eye size={13} /></button>
                        <button onClick={() => openEditProg(p)} style={sIcon}><Pencil size={13} /></button>
                        <button onClick={() => setDeleteProg(p)} style={{ ...sIcon, color: '#DC2626', background: '#FEF2F2' }}><Trash2 size={13} /></button>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.4rem' }}>
                      {[
                        { icon: <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>❖</span>, val: p.jumlah_komponen, label: 'Komponen' },
                        { icon: <Users size={20} />, val: p.jumlah_penerima, label: 'Penerima' },
                        { icon: <AlertTriangle size={20} />, val: p.jumlah_segera_berakhir, label: 'Segera berakhir' },
                      ].map(s => (
                        <div key={s.label} style={{ position: 'relative', background: '#A3CDFE', borderRadius: 8, padding: '0.45rem 0.3rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                          {/* Ikon di pojok kiri atas kotak */}
                          <span style={{ position: 'absolute', top: 6, left: 7, display: 'flex', color: '#1A2C4E' }}>{s.icon}</span>
                          <span style={{ fontWeight: 800, fontSize: '1.7rem', color: '#1A2C4E' }}>{s.val}</span>
                          <div style={{ fontSize: '0.7rem', color: '#1A2C4E', fontWeight: 600, textAlign: 'center', lineHeight: 1.1 }}>{s.label}</div>
                        </div>
                      ))}
                    </div>
                    <button onClick={() => openAssign(p)} style={{ background: '#F7DD7D', color: '#1A2C4E', border: 'none', borderRadius: 8, padding: '0.55rem', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                      <Users size={14} /> Assign Siswa
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Card: Penerima Beasiswa ─────────────────────────────── */}
          {penerimaList.length > 0 && (
            <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 16, boxShadow:'0 1px 3px rgba(0,0,0,0.07)', overflow: 'hidden', marginTop: '1.5rem' }}>
              {/* Card header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <div style={{ width: 38, height: 38, background: '#1A2C4E', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Users size={18} color="#fff" />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1A2C4E' }}>Penerima Beasiswa</div>
                    <div style={{ fontSize: '0.78rem', color: '#64748B' }}>{penerimaList.length} siswa terdaftar di semua program</div>
                  </div>
                </div>
              </div>
              {/* Filter + Search */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.85rem 1.5rem' }}>
                <div style={{ position: 'relative' }}>
                  <select
                    value={penerimaFilter}
                    onChange={e => setPenerimaFilter(e.target.value)}
                    style={{ appearance: 'none', background: '#ffffff', border: '2px solid #a5a9af', borderRadius: 8, padding: '0.45rem 2rem 0.45rem 0.9rem', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', color: '#1A2C4E' }}
                  >
                    <option value="Semua">Semua</option>
                    {programList.map(p => <option key={p.id} value={p.nama}>{p.nama}</option>)}
                  </select>
                  <ChevronDown size={20} style={{ position: 'absolute', right: '0.2rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: '#000000' }} />
                </div>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                  <input
                    value={penerimaSearch}
                    onChange={e => setPenerimaSearch(e.target.value)}
                    placeholder="Cari nama siswa"
                    style={{ ...sInp, paddingLeft: '2.2rem', width: 400, background: '#ffffff' }}
                  />
                </div>
              </div>
              {/* Table */}
              <div style={{ padding: '0 1rem 1rem' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', borderRadius: 10, overflow: 'hidden' }}>
                  <thead>
                    <tr style={{ background: '#1A2C4E', color: '#fff' }}>
                      {['Siswa', 'Potongan', 'Kelas', 'Aksi'].map(h => (
                        <th key={h} style={{ padding: '0.7rem 1rem', textAlign: 'left', fontWeight: 600 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPenerima.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ padding: '2rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.85rem' }}>
                          Tidak ada penerima ditemukan
                        </td>
                      </tr>
                    ) : filteredPenerima.map((r, i) => (
                      <tr key={r.id} style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : undefined }}>
                        {/* Kolom Siswa */}
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <div style={{ width: 36, height: 36, borderRadius: '50%', background: r.kelas_warna ?? '#DBEAFE', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.72rem', color: '#fff', flexShrink: 0 }}>
                              {r.inisial}
                            </div>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600, color: '#1A2C4E' }}>{r.siswa_nama}</span>
                                {r.status === 'aktif'           && <span style={{ background: '#DCFCE7', color: '#15803D', fontSize: '0.65rem', fontWeight: 700, padding: '1px 7px', borderRadius: 20 }}>Aktif</span>}
                                {r.status === 'segera_berakhir' && <span style={{ background: '#FEF3C7', color: '#D97706', fontSize: '0.65rem', fontWeight: 700, padding: '1px 7px', borderRadius: 20 }}>⏱ {labelSisaHari(r.berlaku_sampai!)}</span>}
                                {r.status === 'berakhir'        && <span style={{ background: '#FEE2E2', color: '#DC2626', fontSize: '0.65rem', fontWeight: 700, padding: '1px 7px', borderRadius: 20 }}>Berakhir</span>}
                              </div>
                              <div style={{ fontSize: '0.73rem', color: '#94A3B8' }}>{r.program_nama}</div>
                            </div>
                          </div>
                        </td>
                        {/* Kolom Potongan */}
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <div style={{ fontWeight: 700, color: '#1A2C4E' }}>
                            {r.jenis_potongan === 'persen' ? `${r.persen ?? 0}%` : fRp(r.nominal ?? 0)}
                          </div>
                          {r.berlaku_sampai && <div style={{ fontSize: '0.73rem', color: '#94A3B8' }}>{fTgl(r.berlaku_sampai)}</div>}
                        </td>
                        {/* Kolom Kelas */}
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <span style={{ background: r.kelas_warna ?? '#DBEAFE', color: '#fff', padding: '2px 10px', borderRadius: 6, fontSize: '0.8rem', fontWeight: 700, display: 'inline-block', whiteSpace: 'nowrap' }}>
                            {r.kelas_nama}
                          </span>
                        </td>
                        {/* Kolom Aksi */}
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <div style={{ display: 'flex', gap: '0.35rem' }}>
                            <button onClick={() => setDetailPenerima(r)} style={sIcon}><Eye size={13} /></button>
                            <button onClick={() => openEditPenerima(r)} style={sIcon}><Pencil size={13} /></button>
                            <button onClick={() => setDeletePenerima(r)} style={{ ...sIcon, color: '#DC2626', background: '#FEF2F2' }}><Trash2 size={13} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ══ TAB: POTONGAN PERSONAL ═════════════════════════════════════════ */}
      {!isProgram && (
        <>

          {/* Pt form slide */}
          <div style={{ display: 'grid', gridTemplateRows: ptShowForm && !ptClosing ? '1fr' : '0fr', transition: 'grid-template-rows 0.32s cubic-bezier(0.4,0,0.2,1)', marginBottom: ptShowForm && !ptClosing ? '1.25rem' : 0 }}>
            <div style={{ overflow: 'hidden' }}>
              {ptShowForm && (
                <div style={sCard}>
                  {/* Jenjang */}
                  <div style={{ marginBottom: '1.25rem' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E', marginBottom: '0.2rem' }}>Filter jenjang</div>
                    <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: '0.6rem' }}>Pilih jenjang dulu, bisa ganti untuk tambah siswa dari jenjang lain</div>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      {uniqueJenjang.map(j => (
                        <button key={j} onClick={() => { setPtJenjang(j); setPtSearch(''); setPtResults([]) }}
                          style={{ padding: '0.35rem 0.85rem', borderRadius: 6, fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', border: '1.5px solid', fontFamily: 'inherit', background: ptJenjang === j ? '#DBEAFE' : '#fff', color: ptJenjang === j ? '#1E40AF' : '#475569', borderColor: ptJenjang === j ? '#93C5FD' : '#CBD5E1', transition: 'all 0.15s' }}>
                          Kelas {j}
                        </button>
                      ))}
                    </div>
                  </div>
                  <SiswaSearchRow search={ptSearch} results={ptResults} onSearch={handlePtSearch} onAdd={addToPt} />
                  <div style={sDivider} />
                  <div style={{ marginBottom: '1.25rem' }}>
                    <label style={sLbl}>Alasan potongan</label>
                    <input value={ptAlasan} onChange={e => setPtAlasan(e.target.value)} placeholder="Contoh: Orang tua meninggal, Pemenang lomba cerdas cermat" style={sInp} />
                  </div>
                  <div style={sDivider} />
                  <KomponenSelector label="Komponen yang dipotong" list={komponenList} selected={ptKomponen} onChange={setPtKomponen} />
                  <div style={sDivider} />
                  <JenisRow jenis={ptJenis} besaran={ptBesaran} onJenis={setPtJenis} onBesaran={setPtBesaran} />
                  <div style={sDivider} />
                  <RentangBulan idAwal="pt" mulai={ptMulai} sampai={ptSampai} onMulai={v => { setPtMulai(v); setPtError('') }} onSampai={v => { setPtSampai(v); setPtError('') }}
                    pilihan={pilihanBulan(taAktif, ptMulai, ptSampai)} />
                  {ptRows.length > 0 && (
                    <>
                      <div style={sDivider} />
                      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E' }}>Siswa</div>
                          <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 4 }}><Users size={12} /> {ptRows.length} siswa dipilih</div>
                        </div>
                      </div>
                      <SiswaTable rows={ptRows.map(r => ({ siswa_id: r.siswa.id, nama: r.siswa.nama, kelas_nama: r.siswa.kelas_nama, kelas_warna: r.siswa.kelas_warna, berlaku_sampai: r.berlaku_sampai }))}
                        tanpaTanggal
                        onRemove={i => setPtRows(prev => prev.filter((_, j) => j !== i))} />
                    </>
                  )}
                  {ptError && <div style={{ ...sErrorBox, marginTop: '1.25rem' }}>{ptError}</div>}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
                    <button onClick={closePtForm} style={sBtnYellow}>Batalkan Pembuatan <X size={15} /></button>
                    <button onClick={savePt} disabled={ptSaving || ptRows.length === 0 || ptKomponen.size === 0} style={{ ...sBtnYellow, opacity: ptRows.length === 0 || ptKomponen.size === 0 ? 0.6 : 1 }}>
                      {ptSaving ? 'Menyimpan...' : <>Simpan &amp; Lanjutkan →</>}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Empty or list */}
          {potonganList.length === 0 && !ptShowForm ? (
            <div style={{ ...sCard, minHeight: 340, display: 'flex', flexDirection: 'column' }}>
              <div style={{ position: 'absolute', top: '1rem', right: '1rem' }}>
                <button onClick={openPtForm} style={sBtnYellow}>Tambah Potongan <Image src="/icons/IconEdit2.png" width={18} height={18} alt="edit" /></button>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 2rem', textAlign: 'center', marginBottom: -30 }}>
                <Scissors size={68} strokeWidth={0.9} color="#CBD5E1" style={{ marginBottom: '1rem' }} />
                <div style={{ fontWeight: 700, fontSize: '1.3rem', color: '#6F788A', marginBottom: '0.35rem' }}>Belum ada potongan personal</div>
                <div style={{ fontSize: '1rem', color: '#94A3B8', maxWidth: 290, lineHeight: 1.6 }}>Tambahkan potongan untuk kondisi mendadak</div>
              </div>
            </div>
          ) : potonganList.length > 0 && (
            <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderLeft: '28px solid #1A2C4E', borderRadius: 16, boxShadow: '0 2px 16px rgba(26,44,78,0.08)', overflow: 'hidden' }}>
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flex: 1 }}>
                  <div style={{ width: 52, height: 52, background: '#1A2C4E', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Scissors size={22} color="#fff" />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1A2C4E' }}>Potongan personal</div>
                    <div style={{ fontSize: '0.83rem', color: '#64748B' }}>Berikan potongan kepada siswa yang membutuhkan</div>
                  </div>
                </div>
                {!ptShowForm && (
                  <button onClick={openPtForm} style={{ background: '#1A2C4E', color: '#fff', border: 'none', padding: '0.55rem 1.1rem', borderRadius: 8, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
                    <Plus size={14} /> Berikan Potongan Individu
                  </button>
                )}
              </div>
              {/* Stats */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', padding: '1.25rem 1.5rem 0', maxWidth: 440 }}>
                {[
                  { label: 'Potongan aktif', val: potonganList.filter(r => r.status === 'aktif' || r.status === 'segera_berakhir').length, icon: <Bell size={16} color="#3B82F6" /> },
                  { label: 'Segera berakhir', val: potonganList.filter(r => r.status === 'segera_berakhir').length, icon: <AlertTriangle size={16} color="#F59E0B" /> },
                ].map(c => (
                  <div key={c.label} style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '0.85rem 1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: 600 }}>{c.label}</div>{c.icon}
                    </div>
                    <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#1A2C4E', marginTop: '0.25rem' }}>{c.val}</div>
                  </div>
                ))}
              </div>
              {/* Filter + Search */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem 1.5rem 0.75rem' }}>
                <select value={ptFilter} onChange={e => setPtFilter(e.target.value)}
                  style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: '0.45rem 0.9rem', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', color: '#1A2C4E' }}>
                  {['Semua', 'Akan datang', 'Aktif', 'Segera berakhir', 'Berakhir'].map(f => <option key={f}>{f}</option>)}
                </select>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                  <input value={ptSearchQ} onChange={e => setPtSearchQ(e.target.value)} placeholder="Cari nama siswa" style={{ ...sInp, paddingLeft: '2.2rem', width: 220, background: '#F8FAFC' }} />
                </div>
              </div>
              {/* Table */}
              <div style={{ padding: '0 1rem 1rem' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', borderRadius: 10, overflow: 'hidden' }}>
                <thead>
                  <tr style={{ background: '#1A2C4E', color: '#fff' }}>
                    {['Nama', 'Potongan', 'Komponen', 'Kelas', 'Aksi'].map(h => <th key={h} style={{ padding: '0.7rem 1rem', textAlign: 'left', fontWeight: 600 }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {filteredPot.map((r, i) => (
                    <tr key={r.id} style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : undefined }}>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                          <div style={{ width: 36, height: 36, borderRadius: '50%', background: r.kelas_warna ?? '#DBEAFE', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.72rem', color: '#1A2C4E', flexShrink: 0 }}>{r.inisial}</div>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                              <span style={{ fontWeight: 600, color: '#1A2C4E' }}>{r.siswa_nama}</span>
{r.status === 'akan_datang'     && <span style={{ background: '#DBEAFE', color: '#1D4ED8', fontSize: '0.68rem', fontWeight: 700, padding: '1px 8px', borderRadius: 20 }}>Akan datang</span>}
                              {r.status === 'aktif'           && <span style={{ background: '#DCFCE7', color: '#15803D', fontSize: '0.68rem', fontWeight: 700, padding: '1px 8px', borderRadius: 20 }}>Aktif</span>}
                              {r.status === 'segera_berakhir' && <span style={{ background: '#FEF3C7', color: '#D97706', fontSize: '0.68rem', fontWeight: 700, padding: '1px 8px', borderRadius: 20 }}>⏱ {labelSisaHari(r.berlaku_sampai!)}</span>}
                              {r.status === 'berakhir'        && <span style={{ background: '#FEE2E2', color: '#DC2626', fontSize: '0.68rem', fontWeight: 700, padding: '1px 8px', borderRadius: 20 }}>Berakhir</span>}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>{r.alasan}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ fontWeight: 700, color: '#1A2C4E' }}>{r.jenis_potongan === 'persen' ? `${r.persen ?? 0}%` : fRp(r.nominal ?? 0)}</div>
                        <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>{labelMasa(r)}</div>
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <BadgeKomponen list={komponenDipotong(r.komponen_ids)} />
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <span style={{ background: r.kelas_warna ?? '#DBEAFE', color: '#ffffff', padding: '2px 10px', borderRadius: 6, fontSize: '0.8rem', fontWeight: 700, display: 'inline-block', whiteSpace: 'nowrap' }}>{r.kelas_nama}</span>
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          <button onClick={() => setDetailPot(r)} style={sIcon}><Eye size={13} /></button>
                          <button onClick={() => openEditPot(r)} style={sIcon}><Pencil size={13} /></button>
                          <button onClick={() => { setPotError(''); setDeletePot(r) }} style={{ ...sIcon, color: '#DC2626', background: '#FEF2F2' }}><Trash2 size={13} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ══ MODAL: EDIT PROGRAM ════════════════════════════════════════ */}
      {editProg && (
        <Modal onClose={() => setEditProg(null)}>
          <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>Edit Program Beasiswa</div>
                <div style={{ fontSize: '0.82rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                  <Image src="/icons/Folder.png" width={15} height={12} alt="" /> {editProg.nama}
                </div>
              </div>
              <button onClick={() => setEditProg(null)} style={sBtnX}><X size={20} /></button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <label style={sLbl}>Nama program</label>
                <input value={editNama} onChange={e => setEditNama(e.target.value)} autoFocus style={sInp} />
              </div>
              <div>
                <label style={sLbl}>Keterangan <span style={{ fontWeight: 400, color: '#94A3B8' }}>(Opsional)</span></label>
                <input value={editKet} onChange={e => setEditKet(e.target.value)} style={sInp} />
              </div>
            </div>
            <div style={sDivider} />
            <KomponenSelector label="Komponen yang dipotong" list={komponenList} selected={editKomponen} onChange={setEditKomponen} />
            <div style={sDivider} />
            <JenisRow jenis={editJenis} besaran={editBesaran} onJenis={setEditJenis} onBesaran={setEditBesaran} />
          </div>
          <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button onClick={() => setEditProg(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
            <button onClick={saveEditProg} disabled={editSaving || !editNama.trim()} style={{ background: '#1A2C4E', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: !editNama.trim() ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: !editNama.trim() ? 0.6 : 1 }}>
              {editSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: HAPUS PROGRAM ═══════════════════════════════════════ */}
      {deleteProg && (
        <Modal onClose={() => setDeleteProg(null)} maxWidth={420}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#DC2626' }}>Hapus Program Beasiswa</div>
              <button onClick={() => setDeleteProg(null)} style={sBtnX}><X size={20} /></button>
            </div>
            <div style={{ fontSize: '0.875rem', color: '#64748B', marginBottom: '1.5rem', lineHeight: 1.7 }}>
              Yakin ingin menghapus program <strong style={{ color: '#1A2C4E' }}>{deleteProg.nama}</strong>?
              {deleteProg.jumlah_penerima > 0 && (
                <> Tindakan ini juga akan menghapus <strong style={{ color: '#DC2626' }}>{deleteProg.jumlah_penerima} penerima</strong> yang terkait.</>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button onClick={() => setDeleteProg(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
              <button onClick={confirmDeleteProg} disabled={deleteLoading} style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', opacity: deleteLoading ? 0.7 : 1 }}>
                {deleteLoading ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: ASSIGN SISWA ═══════════════════════════════════════════ */}
      {assignProg && (
        <Modal onClose={() => setAssignProg(null)}>
          <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>Assign siswa</div>
                <div style={{ fontSize: '0.82rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                  <Image src="/icons/Folder.png" width={15} height={12} alt="" /> {assignProg.nama}
                </div>
              </div>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.5rem' }}>
            {/* Jenjang */}
            <div style={{ marginBottom: '1.25rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E', marginBottom: '0.2rem' }}>Filter jenjang</div>
              <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: '0.6rem' }}>Pilih jenjang dulu, bisa ganti untuk tambah siswa dari jenjang lain</div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {uniqueJenjang.map(j => (
                  <button key={j} onClick={() => { setAssignJenjang(j); setAssignSearch(''); setAssignResults([]) }}
                    style={{ padding: '0.35rem 0.85rem', borderRadius: 6, fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', border: '1.5px solid', fontFamily: 'inherit', background: assignJenjang === j ? '#DBEAFE' : '#fff', color: assignJenjang === j ? '#1E40AF' : '#475569', borderColor: assignJenjang === j ? '#93C5FD' : '#CBD5E1' }}>
                    Kelas {j}
                  </button>
                ))}
              </div>
            </div>
            <SiswaSearchRow search={assignSearch} results={assignResults} onSearch={handleAssignSearch} onAdd={addToAssign} />
            {assignRows.length > 0 && (
              <>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E' }}>Siswa &amp; tanggal berakhir</div>
                    <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 4 }}><Users size={12} /> {assignRows.length} siswa dipilih</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <input type="date" value={assignGlobal} onChange={e => setAssignGlobal(e.target.value)} style={{ ...sInp, padding: '0.35rem 0.6rem', fontSize: '0.8rem', width: 150 }} />
                    <button onClick={() => setAssignRows(prev => prev.map(r => ({ ...r, berlaku_sampai: assignGlobal })))}
                      style={{ background: '#fff', border: '1.5px solid #1A2C4E', color: '#1A2C4E', borderRadius: 8, padding: '0.4rem 0.85rem', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                      + Samakan Tanggal
                    </button>
                  </div>
                </div>
                <SiswaTable rows={assignRows}
                  onDateChange={(i, v) => setAssignRows(prev => prev.map((x, j) => j === i ? { ...x, berlaku_sampai: v } : x))}
                  onRemove={i => setAssignRows(prev => prev.filter((_, j) => j !== i))} />
              </>
            )}
            <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: 5, marginTop: '0.75rem' }}>
              <Bell size={13} /> Notifikasi H-7 dikirimkan otomatis per siswa
            </div>
          </div>
          <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button onClick={() => setAssignProg(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
            <button onClick={saveAssign} disabled={assignSaving || assignRows.length === 0} style={{ background: '#1A2C4E', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: assignRows.length === 0 ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: assignRows.length === 0 ? 0.6 : 1 }}>
              {assignSaving ? 'Menyimpan...' : 'Simpan Siswa'}
            </button>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: DETAIL PROGRAM ════════════════════════════════════════ */}
      {detailProg && (
        <Modal onClose={() => setDetailProg(null)} maxWidth={460}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>{detailProg.nama}</div>
                {detailProg.keterangan && <div style={{ fontSize: '0.83rem', color: '#64748B', marginTop: 2 }}>{detailProg.keterangan}</div>}
              </div>
              <button onClick={() => setDetailProg(null)} style={sBtnX}><X size={20} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '0.5rem', marginBottom: '1rem' }}>
              {[['Komponen', detailProg.jumlah_komponen], ['Penerima', detailProg.jumlah_penerima], ['Segera berakhir', detailProg.jumlah_segera_berakhir]].map(([l, v]) => (
                <div key={String(l)} style={{ background: '#DBEAFE', borderRadius: 8, padding: '0.75rem', textAlign: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.25rem', color: '#1A2C4E' }}>{v}</div>
                  <div style={{ fontSize: '0.68rem', color: '#3B82F6', fontWeight: 600 }}>{l}</div>
                </div>
              ))}
            </div>
            <div style={{ background: '#F8FAFC', borderRadius: 8, padding: '0.85rem 1rem' }}>
              <div style={{ fontSize: '0.8rem', color: '#64748B', marginBottom: '0.25rem' }}>Nilai potongan</div>
              <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>{detailProg.jenis_potongan === 'persen' ? `${detailProg.persen ?? 0}%` : fRp(detailProg.nominal ?? 0)}</div>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: DETAIL POTONGAN ══════════════════════════════════════ */}
      {detailPot && (
        <Modal onClose={() => setDetailPot(null)} maxWidth={420}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <div style={{ width: 42, height: 42, borderRadius: '50%', background: detailPot.kelas_warna ?? '#DBEAFE', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: '#1A2C4E' }}>{detailPot.inisial}</div>
                <div>
                  <div style={{ fontWeight: 700, color: '#1A2C4E' }}>{detailPot.siswa_nama}</div>
                  <div style={{ fontSize: '0.8rem', color: '#64748B' }}>{detailPot.kelas_nama}</div>
                </div>
              </div>
              <button onClick={() => setDetailPot(null)} style={sBtnX}><X size={20} /></button>
            </div>
            {[
              { label: 'Alasan', val: detailPot.alasan ?? '—' },
              { label: 'Potongan', val: detailPot.jenis_potongan === 'persen' ? `${detailPot.persen ?? 0}%` : fRp(detailPot.nominal ?? 0) },
              { label: 'Komponen', val: komponenDipotong(detailPot.komponen_ids).map(k => k.nama).join(', ') || '—' },
              { label: 'Bulan tagihan', val: labelMasa(detailPot) },
              { label: 'Status', val: LABEL_STATUS[detailPot.status] },
            ].map(item => (
              <div key={item.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem 0', borderBottom: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.83rem', color: '#64748B' }}>{item.label}</span>
                <span style={{ fontSize: '0.83rem', fontWeight: 600, color: '#1A2C4E' }}>{item.val}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* ══ MODAL: DETAIL PENERIMA ══════════════════════════════════════ */}
      {detailPenerima && (
        <Modal onClose={() => setDetailPenerima(null)} maxWidth={420}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <div style={{ width: 42, height: 42, borderRadius: '50%', background: detailPenerima.kelas_warna ?? '#DBEAFE', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: '#fff', fontSize: '0.85rem' }}>{detailPenerima.inisial}</div>
                <div>
                  <div style={{ fontWeight: 700, color: '#1A2C4E' }}>{detailPenerima.siswa_nama}</div>
                  <div style={{ fontSize: '0.8rem', color: '#64748B' }}>{detailPenerima.kelas_nama}</div>
                </div>
              </div>
              <button onClick={() => setDetailPenerima(null)} style={sBtnX}><X size={20} /></button>
            </div>
            {[
              { label: 'Program', val: detailPenerima.program_nama },
              { label: 'Potongan', val: detailPenerima.jenis_potongan === 'persen' ? `${detailPenerima.persen ?? 0}%` : fRp(detailPenerima.nominal ?? 0) },
              { label: 'Berlaku sampai', val: detailPenerima.berlaku_sampai ? fTgl(detailPenerima.berlaku_sampai) : 'Tidak ada batas' },
              { label: 'Status', val: LABEL_STATUS[detailPenerima.status] },
            ].map(item => (
              <div key={item.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem 0', borderBottom: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.83rem', color: '#64748B' }}>{item.label}</span>
                <span style={{ fontSize: '0.83rem', fontWeight: 600, color: '#1A2C4E' }}>{item.val}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* ══ MODAL: EDIT PENERIMA ════════════════════════════════════════ */}
      {editPenerima && (
        <Modal onClose={() => setEditPenerima(null)} maxWidth={420}>
          <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>Edit Penerima</div>
                <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>{editPenerima.siswa_nama} · {editPenerima.program_nama}</div>
              </div>
              <button onClick={() => setEditPenerima(null)} style={sBtnX}><X size={20} /></button>
            </div>
          </div>
          <div style={{ padding: '1.25rem 1.5rem' }}>
            <label style={sLbl}>Berlaku sampai</label>
            <input type="date" value={editPenerimaTgl} onChange={e => setEditPenerimaTgl(e.target.value)} style={sInp} />
            <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginTop: '0.4rem' }}>Kosongkan jika tidak ada batas waktu</div>
          </div>
          <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button onClick={() => setEditPenerima(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
            <button onClick={saveEditPenerima} disabled={editPenerimaSaving} style={{ background: '#1A2C4E', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', opacity: editPenerimaSaving ? 0.7 : 1 }}>
              {editPenerimaSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: HAPUS PENERIMA ═══════════════════════════════════════ */}
      {deletePenerima && (
        <Modal onClose={() => setDeletePenerima(null)} maxWidth={420}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#DC2626' }}>Hapus Penerima Beasiswa</div>
              <button onClick={() => setDeletePenerima(null)} style={sBtnX}><X size={20} /></button>
            </div>
            <div style={{ fontSize: '0.875rem', color: '#64748B', marginBottom: '1.5rem', lineHeight: 1.7 }}>
              Yakin ingin menghapus <strong style={{ color: '#1A2C4E' }}>{deletePenerima.siswa_nama}</strong> dari program <strong style={{ color: '#1A2C4E' }}>{deletePenerima.program_nama}</strong>?
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button onClick={() => setDeletePenerima(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
              <button onClick={confirmDeletePenerima} disabled={deletePenerimaLoading} style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', opacity: deletePenerimaLoading ? 0.7 : 1 }}>
                {deletePenerimaLoading ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: EDIT POTONGAN ════════════════════════════════════════ */}
      {editPot && (
        <Modal onClose={() => setEditPot(null)} maxWidth={480}>
          <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#1A2C4E' }}>Edit Potongan Personal</div>
                <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>{editPot.siswa_nama} · {editPot.kelas_nama}</div>
              </div>
              <button onClick={() => setEditPot(null)} style={sBtnX}><X size={20} /></button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.5rem' }}>
            <div style={{ marginBottom: '1.25rem' }}>
              <label style={sLbl}>Alasan potongan</label>
              <input value={editPotAlasan} onChange={e => setEditPotAlasan(e.target.value)} placeholder="Contoh: Orang tua meninggal" style={sInp} />
            </div>
            <div style={sDivider} />
            <KomponenSelector label="Komponen yang dipotong" list={komponenList} selected={editPotKomponen} onChange={setEditPotKomponen} />
            <div style={sDivider} />
            <JenisRow jenis={editPotJenis} besaran={editPotBesaran} onJenis={setEditPotJenis} onBesaran={setEditPotBesaran} />
            <div style={sDivider} />
            <RentangBulan idAwal="edit-pot" mulai={editPotMulai} sampai={editPotSampai} onMulai={v => { setEditPotMulai(v); setPotError('') }} onSampai={v => { setEditPotSampai(v); setPotError('') }}
              pilihan={pilihanBulan(taAktif, editPotMulai, editPotSampai)} />
            {potError && <div style={{ ...sErrorBox, marginTop: '1.25rem' }}>{potError}</div>}
          </div>
          <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button onClick={() => setEditPot(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
            <button onClick={saveEditPot} disabled={editPotSaving || editPotKomponen.size === 0} style={{ background: '#1A2C4E', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: editPotKomponen.size === 0 ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: editPotSaving || editPotKomponen.size === 0 ? 0.6 : 1 }}>
              {editPotSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </Modal>
      )}

      {/* ══ MODAL: HAPUS POTONGAN ═══════════════════════════════════════ */}
      {deletePot && (
        <Modal onClose={() => setDeletePot(null)} maxWidth={420}>
          <div style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#DC2626' }}>Hapus Potongan Personal</div>
              <button onClick={() => setDeletePot(null)} style={sBtnX}><X size={20} /></button>
            </div>
            <div style={{ fontSize: '0.875rem', color: '#64748B', marginBottom: '1.5rem', lineHeight: 1.7 }}>
              Yakin ingin menghapus potongan personal untuk <strong style={{ color: '#1A2C4E' }}>{deletePot.siswa_nama}</strong>?
              {deletePot.alasan && <> Alasan: <em>{deletePot.alasan}</em>.</>}
              {' '}Potongan siswa lain tidak ikut terhapus.
            </div>
            {potError && <div style={{ ...sErrorBox, marginBottom: '1rem' }}>{potError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button onClick={() => setDeletePot(null)} style={{ background: '#fff', border: '1.5px solid #E2E8F0', color: '#475569', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>Batal</button>
              <button onClick={confirmDeletePot} disabled={deletePotLoading} style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: 8, padding: '0.55rem 1.25rem', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', opacity: deletePotLoading ? 0.7 : 1 }}>
                {deletePotLoading ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Modal({ children, onClose, maxWidth = 640 }: { children: ReactNode; onClose: () => void; maxWidth?: number }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }} onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth, maxHeight: '90vh', overflow: 'hidden', display: 'flex', flexDirection: 'column' }} onClick={e => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

function KomponenSelector({ label, list, selected, onChange }: { label: string; list: KomponenItem[]; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '0.6rem' }}>
        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E' }}>{label}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem' }}>
          <button onClick={() => onChange(new Set(list.map(k => k.id)))} style={sBtnOutline}>Pilih Semua</button>
          <button onClick={() => onChange(new Set())} style={{ ...sBtnOutline, background: '#FEE2E2', color: '#DC2626', borderColor: '#FCA5A5' }}>Hapus Semua</button>
        </div>
      </div>
      <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '0.75rem 1rem', minHeight: 52, maxHeight: 96, overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignContent: 'flex-start' }}>
        {list.map(k => {
          const sel = selected.has(k.id)
          return (
            <button key={k.id} onClick={() => { const n = new Set(selected); if (sel) n.delete(k.id); else n.add(k.id); onChange(n) }}
              style={{ padding: '4px 12px', borderRadius: 20, fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', border: sel ? 'none' : '1.5px solid #CBD5E1', background: sel ? k.warna : '#fff', color: sel ? '#fff' : '#475569', fontFamily: 'inherit', transition: 'all 0.15s' }}>
              {k.nama}
            </button>
          )
        })}
      </div>
      <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginTop: '0.4rem' }}>ⓘ {selected.size} dari {list.length} komponen terpilih</div>
    </div>
  )
}

/** Badge komponen yang dipotong; paling banyak dua, sisanya "+N" dengan daftar lengkap di tooltip */
function BadgeKomponen({ list }: { list: KomponenItem[] }) {
  if (list.length === 0) return <span style={{ color: '#94A3B8' }}>—</span>
  const tampil = list.slice(0, 2)
  const sisa   = list.length - tampil.length
  return (
    <div title={list.map(k => k.nama).join(', ')} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
      {tampil.map(k => (
        <span key={k.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', background: '#D3DFF3', borderRadius: 99, padding: '0.15rem 0.6rem', fontSize: '0.75rem', fontWeight: 600, color: '#1A2C4E', whiteSpace: 'nowrap' }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: k.warna, flexShrink: 0 }} />
          {k.nama}
        </span>
      ))}
      {sisa > 0 && (
        <span style={{ display: 'inline-flex', alignItems: 'center', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 99, padding: '0.15rem 0.6rem', fontSize: '0.75rem', fontWeight: 600, color: '#64748B', whiteSpace: 'nowrap' }}>
          +{sisa}
        </span>
      )}
    </div>
  )
}

function JenisRow({ jenis, besaran, onJenis, onBesaran }: { jenis: 'persen' | 'nominal'; besaran: string; onJenis: (v: 'persen' | 'nominal') => void; onBesaran: (v: string) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
      <div>
        <label style={sLbl}>Jenis potongan</label>
        <div style={{ position: 'relative' }}>
          <select value={jenis} onChange={e => onJenis(e.target.value as 'persen' | 'nominal')} style={{ ...sInp, appearance: 'none', paddingRight: '2rem', cursor: 'pointer' }}>
            <option value="persen">Persen (%)</option>
            <option value="nominal">Nominal (Rp)</option>
          </select>
          <ChevronDown size={14} style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: '#64748B' }} />
        </div>
      </div>
      <div>
        <label style={sLbl}>Besaran default</label>
        <div style={{ position: 'relative' }}>
          <input type="number" min={0} max={jenis === 'persen' ? 100 : undefined} value={besaran} onChange={e => onBesaran(e.target.value)} placeholder="0" style={{ ...sInp, paddingRight: '2.5rem' }} />
          <span style={{ position: 'absolute', right: '0.85rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.85rem', color: '#64748B', fontWeight: 600 }}>{jenis === 'persen' ? '%' : 'Rp'}</span>
        </div>
        {/* Isian kosong cukup diberi tahu; yang terisi tapi tidak sah ditandai merah */}
        {besaran.trim() === ''
          ? <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>Wajib diisi</div>
          : galatBesaran(jenis, besaran) && <div style={{ fontSize: '0.72rem', color: '#DC2626', marginTop: 4 }}>{galatBesaran(jenis, besaran)}</div>}
      </div>
    </div>
  )
}

function highlightText(text: string, query: string): ReactNode {
  if (!query.trim()) return <>{text}</>
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))
  const matchRe = new RegExp(`^${escaped}$`, 'i')
  return (
    <>
      {parts.map((part, i) =>
        matchRe.test(part)
          ? <span key={i} style={{ color: '#eb2c25', fontWeight: 700 }}>{part}</span>
          : <span key={i}>{part}</span>
      )}
    </>
  )
}

function SiswaSearchRow({ search, results, onSearch, onAdd }: { search: string; results: { id: string; nama: string; kelas_nama: string }[]; onSearch: (q: string) => void; onAdd: (s: { id: string; nama: string; kelas_id: string; kelas_nama: string; kelas_jenjang: string; kelas_warna: string | null }) => void }) {
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', position: 'relative' }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
          <input value={search} onChange={e => onSearch(e.target.value)} placeholder="Cari nama siswa di jenjang ini..." style={{ ...sInp, paddingLeft: '2.2rem' }} />
          {results.length > 0 && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.1)', zIndex: 20, maxHeight: 190, overflowY: 'auto' }}>
              {results.map(s => (
                <div key={s.id} onClick={() => onAdd(s as SiswaResult)}
                  style={{ padding: '0.5rem 0.85rem', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#F1F5F9')}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}>
                  <span>{highlightText(s.nama, search)}</span><span style={{ fontSize: '0.75rem', color: '#64748B' }}>{s.kelas_nama}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <button onClick={() => { if (results.length > 0) onAdd(results[0] as SiswaResult) }}
          style={{ background: '#fff', border: '1.5px solid #1A2C4E', color: '#1A2C4E', borderRadius: 8, padding: '0.5rem 1rem', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
          + Tambah
        </button>
      </div>
      <div style={{ fontSize: '0.75rem', color: '#94A3B8', marginTop: '0.3rem' }}>ⓘ Ketik minimal 1 huruf untuk melihat hasil pencarian</div>
    </div>
  )
}

/** "Bulan tagihan yang dipotong": dari bulan … sampai bulan … (lib/masaPotongan) */
function RentangBulan({ idAwal, mulai, sampai, onMulai, onSampai, pilihan }: {
  idAwal: string; mulai: string; sampai: string
  onMulai: (v: string) => void; onSampai: (v: string) => void
  pilihan: { nilai: string; label: string }[]
}) {
  const salah = !!mulai && !!sampai && mulai > sampai
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1A2C4E', marginBottom: '0.2rem' }}>Bulan tagihan yang dipotong</div>
      <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: '0.6rem', lineHeight: 1.5 }}>
        Hanya tagihan bulan-bulan ini yang dipotong. Bulan yang sudah lewat bisa dipilih untuk siswa pindahan.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
        <div>
          <label htmlFor={`${idAwal}-mulai`} style={sLbl}>Mulai bulan</label>
          <select id={`${idAwal}-mulai`} value={mulai} onChange={e => onMulai(e.target.value)} style={{ ...sInp, cursor: 'pointer' }}>
            <option value="">Sejak awal</option>
            {pilihan.map(b => <option key={b.nilai} value={b.nilai}>{b.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${idAwal}-sampai`} style={sLbl}>Sampai bulan</label>
          <select id={`${idAwal}-sampai`} value={sampai} onChange={e => onSampai(e.target.value)} style={{ ...sInp, cursor: 'pointer', borderColor: salah ? '#DC2626' : undefined }}>
            <option value="">Tanpa batas</option>
            {pilihan.map(b => <option key={b.nilai} value={b.nilai}>{b.label}</option>)}
          </select>
        </div>
      </div>
      {salah && <div role="alert" style={{ fontSize: '0.78rem', color: '#DC2626', fontWeight: 600, marginTop: '0.4rem' }}>Bulan mulai tidak boleh sesudah bulan terakhir.</div>}
    </div>
  )
}

function SiswaTable({ rows, onDateChange, onRemove, tanpaTanggal = false }: {
  rows: { siswa_id: string; nama: string; kelas_nama: string; kelas_warna: string | null; berlaku_sampai: string }[]
  onDateChange?: (i: number, v: string) => void
  onRemove: (i: number) => void
  /** Potongan personal: masa berlakunya satu rentang bulan untuk semua siswa */
  tanpaTanggal?: boolean
}) {
  return (
    <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, overflow: 'hidden', marginBottom: '1.25rem' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
        <thead>
          <tr style={{ background: '#1A2C4E', color: '#fff' }}>
            <th style={{ padding: '0.6rem 1rem', textAlign: 'left', fontWeight: 600 }}>Nama</th>
            <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600 }}>Kelas</th>
            {!tanpaTanggal && <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600 }}>Berlaku sampai</th>}
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.siswa_id} style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : undefined }}>
              <td style={{ padding: '0.55rem 1rem', fontWeight: 500, color: '#1A2C4E' }}>{r.nama}</td>
              <td style={{ padding: '0.55rem 0.75rem' }}>
                <span style={{ background: r.kelas_warna ?? '#DBEAFE', color: '#ffffff', padding: '2px 8px', borderRadius: 6, fontSize: '0.78rem', fontWeight: 700, display: 'inline-block', whiteSpace: 'nowrap' }}>{r.kelas_nama}</span>
              </td>
              {!tanpaTanggal && (
                <td style={{ padding: '0.55rem 0.75rem' }}>
                  <input type="date" value={r.berlaku_sampai} onChange={e => onDateChange?.(i, e.target.value)} style={{ ...sInp, padding: '0.3rem 0.5rem', fontSize: '0.8rem' }} />
                </td>
              )}
              <td style={{ padding: '0.55rem 0.5rem' }}>
                <button onClick={() => onRemove(i)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', display: 'flex' }}><X size={16} /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Shared styles ─────────────────────────────────────────────────────────────

const sCard:      CSSProperties = { background: '#fff', border: '1px solid #DBEAFE', borderLeft: '28px solid #1A2C4E', borderRadius: 12, position: 'relative', padding: '1.5rem' }
const sLbl:       CSSProperties = { display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '0.4rem' }
const sInp:       CSSProperties = { width: '100%', border: '2px solid #a5a9af', borderRadius: 8, padding: '0.55rem 0.85rem', fontSize: '0.875rem', fontWeight: 600, color: '#000000', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }
const sDivider:   CSSProperties = { height: 1, background: '#F1F5F9', margin: '0 0 1.25rem' }
const sErrorBox:  CSSProperties = { background: '#FEE2E2', color: '#DC2626', borderRadius: 8, padding: '0.6rem 0.875rem', fontSize: '0.8rem', fontWeight: 600 }
const sBtnOutline:CSSProperties = { background: '#fff', border: '1.5px solid #CBD5E1', color: '#475569', borderRadius: 6, padding: '0.3rem 0.75rem', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }
const sBtnYellow: CSSProperties = { background: '#F7DD7D', color: '#1A2C4E', border: 'none', padding: '0.55rem 1.1rem', borderRadius: 8, fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8 }
const sIcon:      CSSProperties = { background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#64748B', borderRadius: 6, padding: '0.3rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }
const sBtnX:      CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: '0.25rem', display: 'flex' }
