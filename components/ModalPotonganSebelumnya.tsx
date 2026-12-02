'use client'

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, Lock, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { bukanBulanan } from '@/lib/hitungUlangTagihan'
import type { BarisPotongan, HasilPotongan, PermintaanPotongan, SaringPotongan } from '@/lib/potonganSebelumnya'
import { labelBulan } from '@/lib/tunggakanAwal'
import { BlokTeks, giliran } from '@/components/skeleton/Blok'

// Daftar tagihan bulan sebelumnya yang belum lunas dan bisa dipotong (aturannya di
// lib/potonganSebelumnya). Dibuka dua cara:
// - otomatis sesudah potongan disimpan: baru tampil kalau memang ada yang bisa dipotong;
// - lewat tombol di halaman Beasiswa & Potongan, untuk potongan yang sudah lama tersimpan.

const NAVY = '#1A2C4E'
const formatRp = (n: number): string => 'Rp ' + n.toLocaleString('id-ID')

type Balasan<T> = { data: T | null; error: string | null }

async function kirim<T>(permintaan: PermintaanPotongan): Promise<Balasan<T> & { status: number }> {
  const { data: { session } } = await supabase.auth.getSession()
  const res  = await fetch('/api/tagihan/potongan-sebelumnya', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
    body:    JSON.stringify(permintaan),
  }).catch(() => null)
  const json = res ? await res.json().catch(() => null) as Balasan<T> | null : null
  if (!res?.ok || !json?.data) return { data: null, error: json?.error ?? 'Periksa koneksi lalu coba lagi.', status: res?.status ?? 0 }
  return { data: json.data, error: null, status: res.status }
}

export const ModalPotonganSebelumnya = ({ saring, otomatis, onTutup }: {
  saring:   SaringPotongan
  /** Dibuka sendiri sesudah potongan disimpan — tidak tampil kalau tidak ada yang bisa dipotong */
  otomatis: boolean
  onTutup:  () => void
}) => {
  const [baris,     setBaris]     = useState<BarisPotongan[] | null>(null)
  const [dipilih,   setDipilih]   = useState<Set<string>>(new Set())
  const [galatMuat, setGalatMuat] = useState('')
  const [galat,     setGalat]     = useState('')
  const [menyimpan, setMenyimpan] = useState(false)
  const [hasil,     setHasil]     = useState<HasilPotongan | null>(null)
  // Saringannya tetap selama modal terbuka; pemanggil boleh mengirim objek baru tiap render
  const saringRef  = useRef(saring)
  const tutupRef   = useRef(onTutup)
  const pertamaRef = useRef(true)
  useEffect(() => { tutupRef.current = onTutup })

  const muat = useCallback(async (masihAktif: () => boolean) => {
    const r = await kirim<BarisPotongan[]>({ aksi: 'periksa', ...saringRef.current })
    if (!masihAktif()) return
    if (!r.data) { setGalatMuat(r.error ?? ''); return }
    if (otomatis && pertamaRef.current && r.data.length === 0) { tutupRef.current(); return }
    pertamaRef.current = false
    setGalatMuat('')
    setBaris(r.data)
    setDipilih(new Set(r.data.filter(b => !b.terkunci && (bukanBulanan(b.jenis) || b.dariRentang)).map(b => b.tagihan_item_id)))
  }, [otomatis])

  useEffect(() => {
    let batal = false
    void muat(() => !batal)
    return () => { batal = true }
  }, [muat])

  useEffect(() => {
    const tekan = (e: KeyboardEvent) => { if (e.key === 'Escape' && !menyimpan) tutupRef.current() }
    document.addEventListener('keydown', tekan)
    return () => document.removeEventListener('keydown', tekan)
  }, [menyimpan])

  const ubah = (ids: string[], centang: boolean) => {
    setGalat('')
    setDipilih(prev => {
      const baru = new Set(prev)
      for (const id of ids) {
        if (centang) baru.add(id)
        else baru.delete(id)
      }
      return baru
    })
  }

  const terapkan = async () => {
    if (!baris || menyimpan || terpilih.length === 0) return
    setMenyimpan(true)
    setGalat('')
    const r = await kirim<HasilPotongan>({
      aksi: 'terapkan',
      pilihan: terpilih.map(b => ({ tagihan_item_id: b.tagihan_item_id, harga_baru: b.hargaBaru })),
    })
    if (r.data) setHasil(r.data)
    else {
      setGalat(r.error ?? '')
      // Yang dilihat bisa sudah usang, atau sebagian sudah tertulis — tampilkan keadaan terbarunya
      await muat(() => true)
    }
    setMenyimpan(false)
  }

  // Menunggu tanpa tampilan: kebanyakan potongan tidak menyangkut tagihan bulan sebelumnya
  if (otomatis && !baris && !galatMuat) return null

  const bisa     = (baris ?? []).filter(b => !b.terkunci)
  const terpilih = bisa.filter(b => dipilih.has(b.tagihan_item_id))
  const selisih  = terpilih.reduce((s, b) => s + b.harga - b.hargaBaru, 0)
  const perSiswa = new Map<string, BarisPotongan[]>()
  for (const b of baris ?? []) perSiswa.set(b.siswa_id, [...(perSiswa.get(b.siswa_id) ?? []), b])
  const semua    = bisa.length > 0 && terpilih.length === bisa.length

  const isi = (): ReactNode => {
    if (galatMuat) {
      return (
        <div role="alert" style={sPesan}>
          <span style={{ color: '#B91C1C', fontWeight: 600 }}>
            {otomatis && 'Potongan sudah tersimpan, tetapi '}tagihan bulan sebelumnya gagal diperiksa. {galatMuat}
          </span>
          <button type="button" onClick={() => { setGalatMuat(''); void muat(() => true) }} style={sTautan}>Coba lagi</button>
        </div>
      )
    }
    if (!baris) {
      return (
        <div aria-busy="true" style={{ padding: '0.5rem 1.5rem' }}>
          <span role="status" className="skeleton-sr">Memeriksa tagihan bulan sebelumnya…</span>
          {[0, 1, 2].map(i => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.7rem 0' }}>
              <BlokTeks lebar={giliran([210, 170, 190], i)} ukuran="0.85rem" />
              <BlokTeks lebar={140} ukuran="0.85rem" />
            </div>
          ))}
        </div>
      )
    }
    if (hasil) {
      return (
        <div role="status" style={sPesan}>
          <CheckCircle2 size={30} color="#22A35A" strokeWidth={1.8} />
          <span style={{ color: NAVY, fontWeight: 600 }}>
            {hasil.komponen} komponen di {hasil.tagihan} tagihan sudah dipotong.
          </span>
        </div>
      )
    }
    if (baris.length === 0) {
      return <div style={sPesan}>Tidak ada tagihan bulan sebelumnya yang bisa dipotong.</div>
    }
    return [...perSiswa].map(([siswaId, daftar]) => (
      <section key={siswaId} aria-label={daftar[0].siswa_nama} style={{ padding: '0.75rem 1.5rem', borderTop: '1px solid #EEF1F5' }}>
        <div style={{ fontWeight: 700, fontSize: '0.86rem', color: NAVY, marginBottom: 4 }}>
          {daftar[0].siswa_nama}
          {daftar[0].kelas_nama && <span style={{ fontWeight: 500, color: '#8A94A6' }}> · {daftar[0].kelas_nama}</span>}
        </div>
        {daftar.map(b => (
          <label key={b.tagihan_item_id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '0.4rem 0', cursor: b.terkunci ? 'not-allowed' : 'pointer' }}>
            {b.terkunci
              ? <Lock size={14} color="#94A3B8" style={{ width: 16, flexShrink: 0, marginTop: 3 }} />
              : <input type="checkbox" checked={dipilih.has(b.tagihan_item_id)} disabled={menyimpan}
                  onChange={e => ubah([b.tagihan_item_id], e.target.checked)}
                  style={{ width: 16, height: 16, flexShrink: 0, margin: '2px 0 0', accentColor: NAVY, cursor: 'inherit' }} />}
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.1rem 0.75rem', opacity: b.terkunci ? 0.6 : 1 }}>
              <span style={{ fontSize: '0.83rem', color: '#334155' }}>{labelBulan(b)} · {b.nama_komponen}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.83rem', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                <span style={{ color: '#8A94A6' }}>{formatRp(b.harga)}</span>
                <ArrowRight size={12} color="#94A3B8" aria-label="menjadi" />
                <span style={{ fontWeight: 700, color: NAVY }}>{formatRp(b.hargaBaru)}</span>
              </span>
              {(b.terkunci || b.terbayar > 0) && (
                <span style={{ flexBasis: '100%', fontSize: '0.72rem', color: '#8A94A6' }}>
                  {b.terkunci ?? `Sudah dibayar ${formatRp(b.terbayar)}, sisa menjadi ${formatRp(b.hargaBaru - b.terbayar)}`}
                </span>
              )}
            </span>
          </label>
        ))}
      </section>
    ))
  }

  const adaPilihan = !!baris && !hasil && !galatMuat && bisa.length > 0

  return (
    <div style={sLatar} onClick={() => { if (!menyimpan) onTutup() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="judul-potongan-sebelumnya" style={sModal} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1.25rem 1.5rem 0.9rem' }}>
          <div style={{ flex: 1 }}>
            <div id="judul-potongan-sebelumnya" style={{ fontWeight: 800, fontSize: '1.1rem', color: NAVY }}>Potong tagihan bulan sebelumnya?</div>
            {!hasil && (
              <div style={{ fontSize: '0.82rem', color: '#64748B', lineHeight: 1.5, marginTop: 4 }}>
                {otomatis && 'Potongan sudah tersimpan. '}
                Tagihan bulan sebelumnya tidak ikut terpotong dengan sendirinya. Centang yang juga ingin dipotong.
              </div>
            )}
          </div>
          <button type="button" onClick={onTutup} disabled={menyimpan} aria-label="Tutup"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: 4, display: 'flex' }}>
            <X size={18} />
          </button>
        </div>

        {adaPilihan && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 1.5rem 0.6rem', fontSize: '0.78rem', color: '#64748B' }}>
            <span>{terpilih.length} dari {bisa.length} komponen dipilih</span>
            <button type="button" disabled={menyimpan} onClick={() => ubah(bisa.map(b => b.tagihan_item_id), !semua)} style={sTautan}>
              {semua ? 'Kosongkan' : 'Pilih semua'}
            </button>
          </div>
        )}

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', borderBottom: '1px solid #EEF1F5' }}>{isi()}</div>

        {galat && <div role="alert" style={sGalat}>{galat}</div>}
        {adaPilihan && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '0.8rem 1.5rem 0', fontSize: '0.76rem', color: '#92400E', lineHeight: 1.5 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Periksa dulu. Potongan di tagihan bulan sebelumnya tidak bisa dibatalkan, walaupun potongannya nanti diubah atau dihapus.</span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '0.75rem', padding: '1rem 1.5rem 1.25rem' }}>
          {adaPilihan && selisih > 0 && (
            <span style={{ flexBasis: '100%', fontSize: '0.82rem', color: '#64748B' }}>
              Tagihan berkurang <strong style={{ color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{formatRp(selisih)}</strong>
            </span>
          )}
          <button type="button" onClick={onTutup} disabled={menyimpan} style={sBtnBatal}>
            {adaPilihan ? 'Jangan potong' : 'Tutup'}
          </button>
          {adaPilihan && (
            <button type="button" onClick={terapkan} disabled={menyimpan || terpilih.length === 0}
              style={{ ...sBtnSimpan, opacity: menyimpan || terpilih.length === 0 ? 0.55 : 1, cursor: menyimpan ? 'progress' : terpilih.length === 0 ? 'not-allowed' : 'pointer' }}>
              {menyimpan ? 'Menyimpan…' : terpilih.length > 0 ? `Potong ${terpilih.length} komponen` : 'Potong'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Gaya ──────────────────────────────────────────────────────────────────────

const sLatar: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
}
const sModal: CSSProperties = {
  background: '#fff', borderRadius: 16, width: '100%', maxWidth: 560, maxHeight: '90vh',
  overflow: 'hidden', display: 'flex', flexDirection: 'column',
}
const sPesan: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
  padding: '1.75rem 1.5rem', textAlign: 'center', fontSize: '0.85rem', color: '#64748B', lineHeight: 1.5,
}
const sGalat: CSSProperties = {
  margin: '0.8rem 1.5rem 0', background: '#FEE2E2', color: '#B91C1C', borderRadius: 8,
  padding: '0.6rem 0.85rem', fontSize: '0.8rem', fontWeight: 600, lineHeight: 1.45,
}
const sTautan: CSSProperties = {
  background: 'none', border: 'none', padding: 0, color: '#1D4ED8', fontWeight: 700,
  fontSize: '0.78rem', cursor: 'pointer', fontFamily: 'inherit',
}
const sBtnBatal: CSSProperties = {
  background: '#fff', border: '1.5px solid #CBD5E1', color: '#475569', borderRadius: 8,
  padding: '0.55rem 1.1rem', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit',
}
const sBtnSimpan: CSSProperties = {
  background: NAVY, border: `1.5px solid ${NAVY}`, color: '#fff', borderRadius: 8,
  padding: '0.55rem 1.1rem', fontWeight: 700, fontSize: '0.85rem', fontFamily: 'inherit',
}
