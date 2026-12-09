'use client'

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Pencil, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { polaIlike } from '@/lib/polaCari'
import { BULAN_PANJANG } from '@/lib/formatLaporan'
import { tanggalWIB } from '@/lib/rincianKomponen'
import { MAKS_CATATAN_PEMBELIAN, type PembelianBaris } from '@/lib/pembelian'
import { bulanTahunWIB } from '@/lib/pengingat/waktu'
import { Blok, BlokTeks, giliran, LEBAR_NAMA } from '@/components/skeleton/Blok'

// Kartu "Pembelian" di halaman Komponen Individu (keputusan 9 Des 2026, lib/pembelian):
// komponen berjenis per pembelian (mis. Seragam) dicatat satu per pembelian. Setiap
// pembelian masuk tagihan bulan berjalan siswa sebagai baris sendiri, jadi pembelian
// berikutnya tidak menimpa yang sudah lunas. Penulisan lewat /api/tagihan/pembelian.

export interface KomponenPembelian {
  id: string; nama: string; warna: string; nominal_default: number | null
}

interface SiswaCari { id: string; nama: string; kelas_nama: string | null; kelas_warna: string | null }

type Form =
  | { mode: 'baru' }
  | { mode: 'ubah'; baris: PembelianBaris }

const fRp = (n: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n)

const fTanggal = (t: string) =>
  new Date(`${t}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })

const angka = (s: string) => Number(s.replace(/\D/g, '')) || 0
const tampilAngka = (s: string) => { const n = angka(s); return n ? n.toLocaleString('id-ID') : '' }

async function panggil<T>(url: string, init: RequestInit = {}): Promise<{ data: T | null; error: string | null }> {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
  }).catch(() => null)
  if (!res) return { data: null, error: 'Tidak bisa terhubung ke server. Periksa koneksi internet.' }
  const isi = await res.json().catch(() => null) as { data: T | null; error: string | null } | null
  if (!res.ok || !isi) return { data: null, error: isi?.error ?? 'Terjadi kesalahan pada server.' }
  return isi
}

function statusBayar(b: PembelianBaris): { label: string; warna: string; latar: string } {
  if (b.terbayar >= b.nominal) return { label: 'Lunas', warna: '#15803D', latar: '#DCFCE7' }
  if (b.terbayar > 0)          return { label: 'Dicicil', warna: '#B45309', latar: '#FEF3C7' }
  return { label: 'Belum dibayar', warna: '#B91C1C', latar: '#FEE2E2' }
}

// ── Gaya ─────────────────────────────────────────────────────────────────────

const sLabel: CSSProperties = { display: 'block', fontWeight: 700, fontSize: '0.85rem', color: '#1A2C4E', marginBottom: '0.35rem' }
const sInp: CSSProperties = { width: '100%', border: '1.5px solid #CBD5E1', borderRadius: 8, padding: '0.55rem 0.75rem', fontSize: '0.875rem', color: '#1A2C4E', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box', background: '#fff' }
const sBtnNavy: CSSProperties = { background: '#1A2C4E', color: '#fff', border: 'none', padding: '0.55rem 1.1rem', borderRadius: 8, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 7 }
const sBtnGaris: CSSProperties = { background: '#fff', color: '#1A2C4E', border: '1.5px solid #CBD5E1', padding: '0.55rem 1.1rem', borderRadius: 8, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit' }
const sTh: CSSProperties = { padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }
const sTd: CSSProperties = { padding: '0.75rem 1rem', verticalAlign: 'middle' }
const sOverlay: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }
const sModal: CSSProperties = { background: '#fff', borderRadius: 16, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 50px rgba(15,23,42,0.25)' }

// ── Komponen ─────────────────────────────────────────────────────────────────

export function PembelianKomponen({ sekolahId, komponen }: { sekolahId: string; komponen: KomponenPembelian[] }) {
  const [daftar,  setDaftar]  = useState<PembelianBaris[] | null>(null)
  const [galatMuat, setGalatMuat] = useState<string | null>(null)
  const [cari,    setCari]    = useState('')

  const [form,      setForm]      = useState<Form | null>(null)
  const [siswa,     setSiswa]     = useState<SiswaCari | null>(null)
  const [qSiswa,    setQSiswa]    = useState('')
  const [hasilCari, setHasilCari] = useState<SiswaCari[]>([])
  const [kompId,    setKompId]    = useState('')
  const [nominal,   setNominal]   = useState('')
  const [tanggal,   setTanggal]   = useState('')
  const [catatan,   setCatatan]   = useState('')
  const [galat,     setGalat]     = useState<string | null>(null)
  const [simpan,    setSimpan]    = useState(false)
  const [hapus,     setHapus]     = useState<PembelianBaris | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const muat = useCallback(async () => {
    const { data, error } = await panggil<PembelianBaris[]>('/api/tagihan/pembelian')
    setGalatMuat(error)
    if (data) setDaftar(data)
  }, [])

  useEffect(() => {
    let batal = false
    ;(async () => {
      const { data, error } = await panggil<PembelianBaris[]>('/api/tagihan/pembelian')
      if (batal) return
      setGalatMuat(error)
      if (data) setDaftar(data)
    })()
    return () => { batal = true }
  }, [])

  const hariIni = tanggalWIB(new Date())
  const { bulan, tahun } = bulanTahunWIB(new Date())

  const bukaBaru = () => {
    setForm({ mode: 'baru' }); setSiswa(null); setQSiswa(''); setHasilCari([])
    const k = komponen.length === 1 ? komponen[0] : null
    setKompId(k?.id ?? '')
    setNominal(''); setTanggal(hariIni); setCatatan(''); setGalat(null)
  }

  const bukaUbah = (b: PembelianBaris) => {
    setForm({ mode: 'ubah', baris: b })
    setSiswa({ id: b.siswa_id, nama: b.siswa_nama, kelas_nama: b.kelas_nama, kelas_warna: b.kelas_warna })
    setKompId(b.komponen_id ?? ''); setNominal(b.nominal.toLocaleString('id-ID'))
    setTanggal(b.tanggal); setCatatan(b.catatan ?? ''); setGalat(null)
  }

  const tutup = () => { if (!simpan) setForm(null) }

  const cariSiswa = (q: string) => {
    setQSiswa(q)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      if (!q.trim()) { setHasilCari([]); return }
      const { data } = await supabase
        .from('siswa')
        .select('id, nama, kelas:kelas_id(nama, warna)')
        .eq('sekolah_id', sekolahId).eq('status', 'aktif').ilike('nama', polaIlike(q))
        .order('nama').limit(20)
      type Raw = { id: string; nama: string; kelas: { nama: string; warna: string | null } | null }
      setHasilCari(((data ?? []) as unknown as Raw[]).map(s => ({
        id: s.id, nama: s.nama, kelas_nama: s.kelas?.nama ?? null, kelas_warna: s.kelas?.warna ?? null,
      })))
    }, 280)
  }

  const kirim = async () => {
    if (!form) return
    const isian = { nominal: angka(nominal), tanggal, catatan: catatan.trim() || null }
    if (form.mode === 'baru' && !siswa) { setGalat('Pilih siswa dulu.'); return }
    if (form.mode === 'baru' && !kompId) { setGalat('Pilih komponen dulu.'); return }
    if (isian.nominal <= 0) { setGalat('Nominal harus lebih dari Rp 0.'); return }
    if (!tanggal || tanggal > hariIni) { setGalat('Tanggal beli tidak boleh di masa depan.'); return }
    setSimpan(true); setGalat(null)
    const { error } = form.mode === 'baru'
      ? await panggil('/api/tagihan/pembelian', { method: 'POST', body: JSON.stringify({ ...isian, siswa_id: siswa!.id, komponen_id: kompId }) })
      : await panggil(`/api/tagihan/pembelian/${form.baris.id}`, { method: 'PATCH', body: JSON.stringify(isian) })
    setSimpan(false)
    if (error) { setGalat(error); return }
    setForm(null)
    await muat()
  }

  const konfirmasiHapus = async () => {
    if (!hapus) return
    setSimpan(true); setGalat(null)
    const { error } = await panggil(`/api/tagihan/pembelian/${hapus.id}`, { method: 'DELETE' })
    setSimpan(false)
    if (error) { setGalat(error); return }
    setHapus(null)
    await muat()
  }

  const tersaring = (daftar ?? []).filter(b => !cari.trim() || b.siswa_nama.toLowerCase().includes(cari.trim().toLowerCase()))
  const bulanTagihan = form?.mode === 'ubah' ? form.baris : { bulan, tahun }

  return (
    <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 16, boxShadow: '0 1px 3px rgba(0,0,0,0.07)', overflow: 'hidden', marginTop: '1.5rem' }}>

      {/* Kepala */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '1.25rem 1.5rem', gap: '0.85rem' }}>
        <div style={{ width: 46, height: 46, background: '#1A2C4E', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <ShoppingBag size={20} color="#fff" />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1A2C4E' }}>Pembelian</div>
          <div style={{ fontSize: '0.83rem', color: '#64748B' }}>
            Komponen yang dibeli satuan (bertipe Per Pembelian), dicatat setiap kali siswa membeli dan masuk tagihan bulan berjalan
          </div>
        </div>
        <button onClick={bukaBaru} style={{ ...sBtnNavy, flexShrink: 0 }}>
          <Plus size={14} /> Catat Pembelian
        </button>
      </div>

      {/* Cari */}
      <div style={{ padding: '0 1.5rem 1rem', borderBottom: '1px solid #F1F5F9' }}>
        <div style={{ position: 'relative', maxWidth: 420 }}>
          <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
          <input value={cari} onChange={e => setCari(e.target.value)} placeholder="Cari nama siswa"
            style={{ ...sInp, border: '2px solid #a5a9af', padding: '0.4rem 0.75rem 0.4rem 2.1rem' }} />
        </div>
      </div>

      {/* Tabel */}
      <div style={{ padding: '1rem 1.5rem 1.5rem', overflowX: 'auto' }}>
        {galatMuat && !daftar ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: '#B91C1C', fontSize: '0.875rem' }}>
            {galatMuat} <button onClick={() => void muat()} style={{ ...sBtnGaris, display: 'inline-block', marginLeft: 8, padding: '0.3rem 0.75rem' }}>Coba lagi</button>
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem', borderRadius: 10, overflow: 'hidden' }}>
            <thead>
              <tr style={{ background: '#1A2C4E', color: '#fff' }}>
                <th style={{ ...sTh, paddingLeft: '1.5rem' }}>Siswa</th>
                <th style={sTh}>Tanggal beli</th>
                <th style={sTh}>Nominal</th>
                <th style={sTh}>Tagihan</th>
                <th style={sTh}>Status</th>
                <th style={{ ...sTh, textAlign: 'center' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {daftar === null ? [0, 1, 2].map(i => (
                <tr key={i} style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : undefined }}>
                  <td style={{ ...sTd, paddingLeft: '1.5rem' }}>
                    <BlokTeks lebar={giliran(LEBAR_NAMA, i)} />
                    <BlokTeks lebar={giliran([90, 120, 70], i)} ukuran="0.75rem" />
                  </td>
                  <td style={sTd}><BlokTeks lebar={84} /></td>
                  <td style={sTd}><BlokTeks lebar={giliran([86, 96, 74], i)} /></td>
                  <td style={sTd}><BlokTeks lebar={96} /></td>
                  <td style={sTd}><Blok lebar={giliran([90, 64, 76], i)} tinggi={22} sudut={20} /></td>
                  <td style={sTd}><div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}><Blok lebar={28} tinggi={28} /><Blok lebar={32} tinggi={32} sudut={4} /></div></td>
                </tr>
              )) : tersaring.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '2.5rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.875rem' }}>
                    {daftar.length === 0 ? 'Belum ada pembelian yang dicatat' : 'Tidak ada pembelian yang sesuai pencarian'}
                  </td>
                </tr>
              ) : tersaring.map((b, i) => {
                const st = statusBayar(b)
                return (
                  <tr key={b.id} style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : undefined }}>
                    <td style={{ ...sTd, paddingLeft: '1.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600, color: '#1A2C4E' }}>{b.siswa_nama}</span>
                        {b.kelas_nama && (
                          <span style={{ background: b.kelas_warna ?? '#1A2C4E', color: '#fff', padding: '1px 8px', borderRadius: 6, fontSize: '0.72rem', fontWeight: 700 }}>{b.kelas_nama}</span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#94A3B8', marginTop: 1 }}>
                        {b.nama_komponen}{b.catatan ? ` · ${b.catatan}` : ''}
                      </div>
                    </td>
                    <td style={{ ...sTd, whiteSpace: 'nowrap', color: '#334155' }}>{fTanggal(b.tanggal)}</td>
                    <td style={{ ...sTd, whiteSpace: 'nowrap', fontWeight: 600, color: '#1A2C4E' }}>
                      {fRp(b.nominal)}
                      {b.terbayar > 0 && b.terbayar < b.nominal && (
                        <div style={{ fontSize: '0.72rem', fontWeight: 500, color: '#94A3B8' }}>Sisa {fRp(b.nominal - b.terbayar)}</div>
                      )}
                    </td>
                    <td style={{ ...sTd, whiteSpace: 'nowrap', color: '#334155' }}>{BULAN_PANJANG[b.bulan]} {b.tahun}</td>
                    <td style={sTd}>
                      <span style={{ background: st.latar, color: st.warna, fontSize: '0.72rem', fontWeight: 700, padding: '2px 10px', borderRadius: 20, whiteSpace: 'nowrap' }}>{st.label}</span>
                    </td>
                    <td style={sTd}>
                      <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', alignItems: 'center' }}>
                        <button onClick={() => bukaUbah(b)} disabled={!!b.terkunci} title={b.terkunci ?? 'Ubah pembelian'}
                          style={{ background: 'transparent', border: 'none', cursor: b.terkunci ? 'not-allowed' : 'pointer', color: '#1A2C4E', opacity: b.terkunci ? 0.35 : 1, padding: '0.45rem', display: 'flex' }}>
                          <Pencil size={16} />
                        </button>
                        <button onClick={() => { setGalat(null); setHapus(b) }} disabled={!!b.terkunci} title={b.terkunci ?? 'Hapus pembelian'}
                          style={{ background: '#DA8181', border: 'none', borderRadius: 4, cursor: b.terkunci ? 'not-allowed' : 'pointer', color: '#fff', opacity: b.terkunci ? 0.35 : 1, padding: '0.45rem', display: 'flex', boxShadow: '2px 4px 4px #a8a8a88c' }}>
                          <Trash2 size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        <div style={{ fontSize: '0.75rem', color: '#94A3B8', marginTop: '0.6rem' }}>
          ⓘ Pembelian yang sudah dibayar tidak bisa diubah atau dihapus. Ubah pembayarannya dulu di halaman Pembayaran.
        </div>
      </div>

      {/* Form catat / ubah */}
      {form && (
        <div style={sOverlay} onClick={tutup}>
          <div style={sModal} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={form.mode === 'baru' ? 'Catat pembelian' : 'Ubah pembelian'}>
            <div style={{ display: 'flex', alignItems: 'center', padding: '1.1rem 1.5rem', borderBottom: '1px solid #F1F5F9' }}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#1A2C4E', flex: 1 }}>{form.mode === 'baru' ? 'Catat Pembelian' : 'Ubah Pembelian'}</div>
              <button onClick={tutup} aria-label="Tutup" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', display: 'flex' }}><X size={18} /></button>
            </div>

            <div style={{ padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Siswa */}
              <div>
                <label style={sLabel}>Siswa</label>
                {siswa ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', border: '1.5px solid #CBD5E1', borderRadius: 8, padding: '0.5rem 0.75rem' }}>
                    <span style={{ fontWeight: 600, color: '#1A2C4E', flex: 1 }}>{siswa.nama}</span>
                    {siswa.kelas_nama && <span style={{ background: siswa.kelas_warna ?? '#1A2C4E', color: '#fff', padding: '1px 8px', borderRadius: 6, fontSize: '0.72rem', fontWeight: 700 }}>{siswa.kelas_nama}</span>}
                    {form.mode === 'baru' && (
                      <button onClick={() => { setSiswa(null); setQSiswa(''); setHasilCari([]) }} aria-label="Ganti siswa"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', display: 'flex' }}><X size={15} /></button>
                    )}
                  </div>
                ) : (
                  <div style={{ position: 'relative' }}>
                    <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                    <input autoFocus value={qSiswa} onChange={e => cariSiswa(e.target.value)} placeholder="Ketik nama siswa..." style={{ ...sInp, paddingLeft: '2.2rem' }} />
                    {hasilCari.length > 0 && (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.1)', zIndex: 20, maxHeight: 200, overflowY: 'auto' }}>
                        {hasilCari.map(s => (
                          <div key={s.id} onClick={() => { setSiswa(s); setHasilCari([]) }}
                            style={{ padding: '0.5rem 0.85rem', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between' }}
                            onMouseEnter={e => (e.currentTarget.style.background = '#F1F5F9')}
                            onMouseLeave={e => (e.currentTarget.style.background = '')}>
                            <span>{s.nama}</span>
                            <span style={{ fontSize: '0.75rem', color: '#64748B' }}>{s.kelas_nama ?? '—'}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Komponen */}
              <div>
                <label style={sLabel}>Komponen</label>
                {form.mode === 'ubah' ? (
                  <div style={{ ...sInp, background: '#F8FAFC' }}>{form.baris.nama_komponen}</div>
                ) : (
                  <select value={kompId} onChange={e => setKompId(e.target.value)} style={sInp}>
                    {komponen.length > 1 && <option value="" disabled>Pilih komponen</option>}
                    {komponen.map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
                  </select>
                )}
              </div>

              {/* Nominal + tanggal */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label style={sLabel}>Nominal</label>
                  <div style={{ position: 'relative' }}>
                    <span style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.875rem', color: '#94A3B8' }}>Rp</span>
                    <input inputMode="numeric" value={nominal} placeholder="0"
                      onChange={e => setNominal(tampilAngka(e.target.value))}
                      style={{ ...sInp, paddingLeft: '2.2rem', fontWeight: 600 }} />
                  </div>
                </div>
                <div>
                  <label style={sLabel}>Tanggal beli</label>
                  <input type="date" value={tanggal} max={hariIni} onChange={e => setTanggal(e.target.value)} style={sInp} />
                </div>
              </div>

              {/* Catatan */}
              <div>
                <label style={sLabel}>Catatan <span style={{ fontWeight: 400, color: '#94A3B8' }}>(opsional)</span></label>
                <input value={catatan} maxLength={MAKS_CATATAN_PEMBELIAN} onChange={e => setCatatan(e.target.value)}
                  placeholder="Mis. 2 stel seragam batik, 1 buku paket" style={sInp} />
              </div>

              <div style={{ fontSize: '0.78rem', color: '#92400E', background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 8, padding: '0.55rem 0.8rem', lineHeight: 1.5 }}>
                Masuk tagihan <strong>{BULAN_PANJANG[bulanTagihan.bulan]} {bulanTagihan.tahun}</strong> sebagai tagihan sendiri; pembelian sebelumnya tidak berubah.
                Jatuh temponya mengikuti tagihan bulan itu. Kalau jatuh tempo sudah lewat, pembelian langsung terbaca menunggak.
              </div>

              {galat && <div role="alert" style={{ fontSize: '0.82rem', color: '#B91C1C', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 8, padding: '0.55rem 0.8rem' }}>{galat}</div>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', padding: '0 1.5rem 1.25rem' }}>
              <button onClick={tutup} disabled={simpan} style={sBtnGaris}>Batal</button>
              <button onClick={kirim} disabled={simpan} style={{ ...sBtnNavy, opacity: simpan ? 0.7 : 1 }}>
                {simpan ? 'Menyimpan...' : form.mode === 'baru' ? 'Catat Pembelian' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Konfirmasi hapus */}
      {hapus && (
        <div style={sOverlay} onClick={() => { if (!simpan) setHapus(null) }}>
          <div style={{ ...sModal, maxWidth: 420 }} onClick={e => e.stopPropagation()} role="alertdialog" aria-modal="true" aria-label="Hapus pembelian">
            <div style={{ padding: '1.5rem' }}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#1A2C4E', marginBottom: '0.5rem' }}>Hapus pembelian?</div>
              <div style={{ fontSize: '0.875rem', color: '#475569', lineHeight: 1.6 }}>
                {hapus.nama_komponen} {fRp(hapus.nominal)} untuk <strong>{hapus.siswa_nama}</strong> ({fTanggal(hapus.tanggal)}) dihapus dari
                tagihan {BULAN_PANJANG[hapus.bulan]} {hapus.tahun}, dan total tagihannya ikut turun.
              </div>
              {galat && <div role="alert" style={{ fontSize: '0.82rem', color: '#B91C1C', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 8, padding: '0.55rem 0.8rem', marginTop: '0.85rem' }}>{galat}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
                <button onClick={() => setHapus(null)} disabled={simpan} style={sBtnGaris}>Batal</button>
                <button onClick={konfirmasiHapus} disabled={simpan}
                  style={{ ...sBtnNavy, background: '#DC2626', opacity: simpan ? 0.7 : 1 }}>
                  {simpan ? 'Menghapus...' : 'Hapus'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
