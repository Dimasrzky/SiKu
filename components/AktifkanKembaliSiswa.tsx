'use client'

import { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { supabase } from '@/lib/supabase'

// "Aktifkan kembali" di detail Alumni, khusus siswa pindah/keluar (lib/keluarSiswa poin 5):
// pilih kelas, lalu siswa kembali aktif. Tagihan yang dulu dihapus saat dikeluarkan tidak
// kembali — bulan berjalan diterbitkan ulang oleh hitung ulang, bulan lain lewat Input Tunggakan.

interface KelasPilihan { id: string; nama: string }

export default function AktifkanKembaliSiswa({ siswa, onSelesai }: {
  siswa:     { id: string; nama: string; kelasTerakhir: string | null }
  onSelesai: () => void
}) {
  const [buka,      setBuka]      = useState(false)
  const [kelasList, setKelasList] = useState<KelasPilihan[] | null>(null)
  const [kelasId,   setKelasId]   = useState('')
  const [menyimpan, setMenyimpan] = useState(false)
  const [galat,     setGalat]     = useState('')

  // Daftar kelas baru dimuat saat panel dibuka; kelas terakhirnya dipilih kalau masih ada
  useEffect(() => {
    if (!buka || kelasList) return
    let batal = false
    ;(async () => {
      // Dibatasi ke sekolah akun ini secara eksplisit, tidak hanya mengandalkan RLS
      const { data: { user } } = await supabase.auth.getUser()
      const { data: prof } = user
        ? await supabase.from('profiles').select('sekolah_id').eq('id', user.id).maybeSingle()
        : { data: null }
      const sekolahId = (prof as { sekolah_id?: string | null } | null)?.sekolah_id
      if (batal) return
      if (!sekolahId) { setGalat('Daftar kelas gagal dimuat.'); setKelasList([]); return }
      const { data, error } = await supabase.from('kelas').select('id, nama')
        .eq('sekolah_id', sekolahId).order('nama').limit(200)
      if (batal) return
      if (error) { setGalat('Daftar kelas gagal dimuat.'); setKelasList([]); return }
      const daftar = (data ?? []) as KelasPilihan[]
      setKelasList(daftar)
      const sama = daftar.find(k => k.nama === siswa.kelasTerakhir)
      if (sama) setKelasId(sama.id)
    })()
    return () => { batal = true }
  }, [buka, kelasList, siswa.kelasTerakhir])

  const simpan = async () => {
    if (!kelasId || menyimpan) return
    setMenyimpan(true); setGalat('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` }
      const res = await fetch(`/api/siswa/${encodeURIComponent(siswa.id)}/keluar`, {
        method: 'DELETE', headers, body: JSON.stringify({ kelas_id: kelasId }),
      })
      const json = await res.json().catch(() => null) as { error?: string | null } | null
      if (!res.ok || json?.error) { setGalat(json?.error ?? 'Siswa gagal diaktifkan kembali.'); setMenyimpan(false); return }
      // Siswa aktif lagi di kelas berpaket: tagihan bulan berjalan diterbitkan seperti siswa baru
      fetch('/api/recalculate-tagihan', { method: 'POST', headers: { Authorization: headers.Authorization } }).catch(() => {})
      onSelesai()
    } catch {
      setGalat('Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.')
      setMenyimpan(false)
    }
  }

  if (!buka) {
    return (
      <button onClick={() => setBuka(true)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.55rem 1rem', borderRadius: 10, border: '1.5px solid #1A2C4E', background: '#fff', fontSize: '0.85rem', fontWeight: 700, color: '#1A2C4E', cursor: 'pointer', fontFamily: 'inherit' }}>
        <RotateCcw size={14} /> Aktifkan kembali
      </button>
    )
  }

  return (
    <div style={{ width: '100%', border: '1.5px solid #DBEAFE', background: '#F8FAFF', borderRadius: 12, padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#1A2C4E' }}>Aktifkan kembali {siswa.nama}</div>
      <label style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 600 }}>
        Kelas
        <select value={kelasId} onChange={e => setKelasId(e.target.value)} disabled={!kelasList || menyimpan}
          style={{ display: 'block', width: '100%', marginTop: 4, padding: '0.5rem 0.6rem', border: '1.5px solid #E2E8F0', borderRadius: 8, fontSize: '0.85rem', fontFamily: 'inherit', background: '#fff' }}>
          <option value="">{kelasList ? 'Pilih kelas' : 'Memuat kelas…'}</option>
          {(kelasList ?? []).map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
        </select>
      </label>
      <div style={{ fontSize: '0.74rem', color: '#64748B', lineHeight: 1.5 }}>
        Tagihan bulan ini diterbitkan lagi. Tagihan yang dihapus saat siswa dikeluarkan tidak kembali otomatis; isi lewat Input Tunggakan bila perlu.
      </div>
      {galat && <div role="alert" style={{ fontSize: '0.78rem', color: '#B91C1C' }}>{galat}</div>}
      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
        <button onClick={() => { setBuka(false); setGalat('') }} disabled={menyimpan}
          style={{ padding: '0.45rem 0.9rem', borderRadius: 8, border: '1.5px solid #E2E8F0', background: '#fff', fontSize: '0.8rem', fontWeight: 600, color: '#475569', cursor: 'pointer', fontFamily: 'inherit' }}>
          Batal
        </button>
        <button onClick={simpan} disabled={!kelasId || menyimpan}
          style={{ padding: '0.45rem 0.9rem', borderRadius: 8, border: 'none', background: '#1A2C4E', color: '#fff', fontSize: '0.8rem', fontWeight: 700, fontFamily: 'inherit', cursor: kelasId && !menyimpan ? 'pointer' : 'not-allowed', opacity: kelasId && !menyimpan ? 1 : 0.5 }}>
          {menyimpan ? 'Menyimpan…' : 'Aktifkan'}
        </button>
      </div>
    </div>
  )
}
