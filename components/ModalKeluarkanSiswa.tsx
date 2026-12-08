'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRightLeft, Info, LogOut, Trash2, UserX, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { tanggalWIB } from '@/lib/rincianKomponen'
import {
  bulanTerakhirDitagih, labelBulanTahun, LABEL_JENIS_KELUAR, MAKS_CATATAN_KELUAR,
  type HasilKeluar, type JenisKeluar, type PratinjauKeluar,
} from '@/lib/keluarSiswa'

// Modal "Keluarkan siswa" di Daftar Siswa (aturannya di lib/keluarSiswa). Sebelum disimpan,
// bendahara melihat tagihan mana yang akan dihapus dan berapa sisa yang tetap menjadi
// tunggakan — semua dihitung server, browser hanya menampilkan.

export interface SiswaDikeluarkan {
  id:    string
  nama:  string
  nis:   string | null
  kelas: { nama: string; warna: string } | null
}

type Jawaban<T> = { data: T | null; error: string | null }

async function panggil<T>(metode: 'GET' | 'POST', siswaId: string, query: string, body?: unknown): Promise<Jawaban<T>> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`/api/siswa/${encodeURIComponent(siswaId)}/keluar${query ? `?${query}` : ''}`, {
      method:  metode,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
      body:    body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json().catch(() => null) as Jawaban<T> | null
    if (!res.ok || !json || json.error) return { data: null, error: json?.error ?? 'Terjadi kesalahan. Coba lagi.' }
    return { data: json.data, error: null }
  } catch {
    return { data: null, error: 'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.' }
  }
}

const formatRp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`

const PILIHAN_JENIS: { jenis: JenisKeluar; ikon: React.ReactNode; keterangan: string }[] = [
  { jenis: 'pindah', ikon: <ArrowRightLeft size={18} />, keterangan: 'Melanjutkan di sekolah lain' },
  { jenis: 'keluar', ikon: <UserX size={18} />,          keterangan: 'Berhenti sekolah karena alasan lain' },
]

export default function ModalKeluarkanSiswa({ siswa, onClose, onSelesai }: {
  siswa:     SiswaDikeluarkan
  onClose:   () => void
  onSelesai: (hasil: HasilKeluar) => void
}) {
  const hariIni = tanggalWIB(new Date())
  const [jenis,      setJenis]      = useState<JenisKeluar | null>(null)
  const [tanggal,    setTanggal]    = useState(hariIni)
  const [tagihBulan, setTagihBulan] = useState(true)
  const [catatan,    setCatatan]    = useState('')
  const [hasilMuat,  setHasilMuat]  = useState<{ kunci: string } & Jawaban<PratinjauKeluar> | null>(null)
  const [menyimpan,  setMenyimpan]  = useState(false)
  const [galat,      setGalat]      = useState('')
  const urutanRef = useRef(0)

  const tanggalSah = /^\d{4}-\d{2}-\d{2}$/.test(tanggal) && tanggal <= hariIni
  const bulanKeluar = tanggalSah ? bulanTerakhirDitagih(tanggal, true) : null

  // Pratinjau milik isian yang sedang tampil saja; selama jawabannya belum tiba = memuat
  const kunci     = `${tanggal}|${tagihBulan ? 1 : 0}`
  const terkini   = hasilMuat?.kunci === kunci ? hasilMuat : null
  const memuat    = tanggalSah && !terkini
  const pratinjau = terkini?.data ?? null
  const galatMuat = terkini?.error ?? ''

  // Pratinjau dimuat ulang setiap tanggal / pilihan bulan keluar berubah; hasil lama diabaikan
  useEffect(() => {
    if (!tanggalSah) return
    const urutan = ++urutanRef.current
    const t = setTimeout(async () => {
      const r = await panggil<PratinjauKeluar>('GET', siswa.id,
        `tanggal=${encodeURIComponent(tanggal)}&tagih_bulan_keluar=${tagihBulan ? '1' : '0'}`)
      if (urutan !== urutanRef.current) return
      setHasilMuat({ kunci: `${tanggal}|${tagihBulan ? 1 : 0}`, ...r })
    }, 250)
    return () => clearTimeout(t)
  }, [siswa.id, tanggal, tagihBulan, tanggalSah])

  const dihapus = pratinjau?.sesudah.filter(t => t.alasanTetap === null) ?? []
  const tetap   = pratinjau?.sesudah.filter(t => t.alasanTetap !== null) ?? []
  const siap    = !!jenis && tanggalSah && !!pratinjau && !memuat && !menyimpan

  const simpan = async () => {
    if (!siap || !jenis) return
    setMenyimpan(true); setGalat('')
    const r = await panggil<HasilKeluar>('POST', siswa.id, '', {
      jenis, tanggal, tagihBulanKeluar: tagihBulan, catatan: catatan.trim() || null,
    })
    setMenyimpan(false)
    if (!r.data) { setGalat(r.error ?? 'Siswa gagal dikeluarkan.'); return }
    onSelesai(r.data)
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
      onClick={() => { if (!menyimpan) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="judul-keluarkan"
        style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 520, maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 64px rgba(0,0,0,0.22)', overflow: 'hidden' }}
        onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #F1F5F9', display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div style={{ width: 42, height: 42, borderRadius: '50%', background: '#FEE2E2', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <LogOut size={19} color="#DC2626" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="judul-keluarkan" style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#1A2C4E' }}>Keluarkan siswa</h3>
            <div style={{ fontSize: '0.8rem', color: '#64748B', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {siswa.nama}{siswa.kelas ? ` · Kelas ${siswa.kelas.nama}` : ''}{siswa.nis ? ` · NIS ${siswa.nis}` : ''}
            </div>
          </div>
          <button onClick={onClose} disabled={menyimpan} aria-label="Tutup"
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: 4, display: 'flex' }}>
            <X size={18} />
          </button>
        </div>

        {/* Isi */}
        <div style={{ padding: '1.25rem 1.5rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>

          {/* Jenis */}
          <div>
            <div style={sLabel}>Alasan</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              {PILIHAN_JENIS.map(p => {
                const aktif = jenis === p.jenis
                return (
                  <button key={p.jenis} type="button" onClick={() => setJenis(p.jenis)} aria-pressed={aktif}
                    style={{ textAlign: 'left', padding: '0.75rem 0.85rem', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', border: `1.5px solid ${aktif ? '#1A2C4E' : '#E2E8F0'}`, background: aktif ? '#EFF6FF' : '#fff', transition: 'all 0.12s' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#1A2C4E', fontWeight: 700, fontSize: '0.88rem' }}>
                      {p.ikon} {LABEL_JENIS_KELUAR[p.jenis]}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748B', marginTop: 3 }}>{p.keterangan}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Tanggal */}
          <div>
            <label htmlFor="tanggal-keluar" style={sLabel}>Tanggal keluar</label>
            <input id="tanggal-keluar" type="date" value={tanggal} max={hariIni} onChange={e => setTanggal(e.target.value)}
              style={{ width: '100%', padding: '0.6rem 0.75rem', border: '1.5px solid #E2E8F0', borderRadius: 8, fontSize: '0.875rem', fontFamily: 'inherit', color: '#1A2C4E', boxSizing: 'border-box' }} />
            {!tanggalSah && tanggal && (
              <div style={{ fontSize: '0.75rem', color: '#DC2626', marginTop: 4 }}>Tanggal keluar tidak boleh melewati hari ini.</div>
            )}
            {bulanKeluar && (
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: '0.6rem', fontSize: '0.82rem', color: '#374151', cursor: 'pointer' }}>
                <input type="checkbox" checked={tagihBulan} onChange={e => setTagihBulan(e.target.checked)} style={{ marginTop: 2 }} />
                <span>
                  Tagihan <strong>{labelBulanTahun(bulanKeluar)}</strong> tetap ditagih
                  <span style={{ display: 'block', fontSize: '0.74rem', color: '#64748B', marginTop: 1 }}>
                    Hilangkan centang kalau siswa keluar di awal bulan dan bulan itu tidak ditagih.
                  </span>
                </span>
              </label>
            )}
          </div>

          {/* Pratinjau */}
          {tanggalSah && (
            <div aria-live="polite" style={{ border: '1.5px solid #E2E8F0', borderRadius: 12, padding: '0.9rem 1rem', background: '#F8FAFC' }}>
              {memuat ? (
                <div style={{ fontSize: '0.82rem', color: '#64748B' }}>Memeriksa tagihan siswa…</div>
              ) : galatMuat ? (
                <div style={{ fontSize: '0.82rem', color: '#DC2626', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <AlertTriangle size={14} /> {galatMuat}
                </div>
              ) : pratinjau && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.82rem', color: '#374151' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#1A2C4E', marginBottom: 4 }}>
                      <Trash2 size={14} /> Tagihan sesudah {labelBulanTahun(pratinjau.bulanTerakhir)} yang dihapus
                    </div>
                    {dihapus.length === 0 ? (
                      <div style={{ color: '#64748B' }}>Tidak ada.</div>
                    ) : (
                      <ul style={sDaftar}>
                        {dihapus.map(t => (
                          <li key={t.id} style={sBaris}>
                            <span>{labelBulanTahun(t)}</span><span style={{ fontWeight: 600 }}>{formatRp(t.nominal)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {tetap.length > 0 && (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#92400E', marginBottom: 4 }}>
                        <AlertTriangle size={14} /> Tetap ada (tidak bisa dihapus otomatis)
                      </div>
                      <ul style={sDaftar}>
                        {tetap.map(t => (
                          <li key={t.id} style={sBaris}>
                            <span>{labelBulanTahun(t)} <span style={{ color: '#92400E', fontSize: '0.74rem' }}>· {t.alasanTetap}</span></span>
                            <span style={{ fontWeight: 600 }}>{formatRp(Math.max(0, t.nominal - t.terbayar))} sisa</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '0.65rem' }}>
                    {pratinjau.sisaSampaiKeluar > 0 ? (
                      <>Sisa tagihan sampai {labelBulanTahun(pratinjau.bulanTerakhir)}: <strong style={{ color: '#B91C1C' }}>{formatRp(pratinjau.sisaSampaiKeluar)}</strong> ({pratinjau.bulanBelumLunas} bulan). Tetap tercatat sebagai tunggakan dan masih bisa dibayar lewat Catat Pembayaran Manual.</>
                    ) : (
                      <>Tagihan sampai {labelBulanTahun(pratinjau.bulanTerakhir)} sudah lunas semua.</>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Catatan */}
          <div>
            <label htmlFor="catatan-keluar" style={sLabel}>Catatan <span style={{ fontWeight: 500, color: '#94A3B8' }}>(opsional)</span></label>
            <textarea id="catatan-keluar" value={catatan} maxLength={MAKS_CATATAN_KELUAR} rows={2}
              onChange={e => setCatatan(e.target.value)} placeholder="Misal: pindah ke SMA N 1 ikut orang tua"
              style={{ width: '100%', padding: '0.6rem 0.75rem', border: '1.5px solid #E2E8F0', borderRadius: 8, fontSize: '0.85rem', fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }} />
          </div>

          <div style={{ display: 'flex', gap: 8, fontSize: '0.76rem', color: '#64748B', lineHeight: 1.5 }}>
            <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Siswa pindah ke halaman Alumni dan tidak ditagih lagi. Riwayat pembayarannya tetap tersimpan. Kalau salah, siswa bisa diaktifkan kembali dari halaman Alumni.</span>
          </div>

          {galat && (
            <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', borderRadius: 8, padding: '0.6rem 0.8rem', fontSize: '0.82rem' }}>{galat}</div>
          )}
        </div>

        {/* Tombol */}
        <div style={{ padding: '0.9rem 1.5rem', borderTop: '1px solid #F1F5F9', display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' }}>
          <button onClick={onClose} disabled={menyimpan}
            style={{ padding: '0.6rem 1.25rem', borderRadius: 8, border: '1.5px solid #1A2C4E', background: '#fff', color: '#1A2C4E', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit' }}>
            Batal
          </button>
          <button onClick={simpan} disabled={!siap}
            title={!jenis ? 'Pilih alasan dulu' : undefined}
            style={{ padding: '0.6rem 1.25rem', borderRadius: 8, border: 'none', background: '#DC2626', color: '#fff', fontWeight: 700, fontSize: '0.875rem', fontFamily: 'inherit', cursor: siap ? 'pointer' : 'not-allowed', opacity: siap ? 1 : 0.5 }}>
            {menyimpan ? 'Menyimpan…' : 'Keluarkan siswa'}
          </button>
        </div>
      </div>
    </div>
  )
}

const sLabel: React.CSSProperties = { display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#1A2C4E', marginBottom: '0.4rem' }
const sDaftar: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 3 }
const sBaris: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: '1rem', background: '#fff', border: '1px solid #EEF2F7', borderRadius: 6, padding: '0.35rem 0.6rem' }
