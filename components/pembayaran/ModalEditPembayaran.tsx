'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, Lock, Trash2, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import {
  MAKS_ALASAN, MIN_ALASAN,
  type DataEditPembayaran, type HapusPembayaran, type UbahPembayaran, type UnitEdit,
} from '@/lib/editPembayaran'
import { formatRupiah } from '@/lib/formatLaporan'
import { bagiPerUnit, kunciUnit, labelUnit, tanggalWIB } from '@/lib/rincianKomponen'
import { labelBulan } from '@/lib/tunggakanAwal'
import { BlokTeks, giliran } from '@/components/skeleton/Blok'
import { PilihMetode } from '@/components/pembayaran/PilihMetode'
import { labelMetodeBayar, metodeSah, type MetodeBayar } from '@/lib/metodeBayar'

// Isi tombol pensil di halaman Pembayaran: mengubah atau menghapus satu pembayaran yang
// dicatat bendahara (aturannya di lib/editPembayaran). Susunannya mengikuti Catat Pembayaran
// Manual, ditambah alasan dan ringkasan Sebelum → Sesudah.
//
// Berbeda dari Catat Pembayaran, mencentang komponen tidak mengisi ulang jumlahnya: uang yang
// diterima biasanya tetap, yang salah komponen atau bulannya.

export type HasilEdit =
  | { aksi: 'ubah'; tanggal: string; jumlahBaris: number }
  | { aksi: 'hapus' }

type Jawaban<T> = { data: T; error: null } | { data: null; error: string; usang: boolean }

/** `usang` = data di layar mungkin sudah tidak sama dengan yang tersimpan */
async function panggil<T>(id: string, method: 'GET' | 'PATCH' | 'DELETE', isi?: UbahPembayaran | HapusPembayaran): Promise<Jawaban<T>> {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(`/api/pembayaran/${id}`, {
    method,
    headers: {
      Authorization: `Bearer ${session?.access_token ?? ''}`,
      ...(isi ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(isi ? { body: JSON.stringify(isi) } : {}),
  }).catch(() => null)
  const json = res ? await res.json().catch(() => null) as { data: T | null; error: string | null } | null : null
  if (res?.ok && json?.data) return { data: json.data, error: null }
  if (json?.error) return { data: null, error: json.error, usang: res?.status === 404 || res?.status === 409 }
  // Tanpa jawaban server, perubahannya bisa saja sudah tersimpan
  return method === 'GET'
    ? { data: null, error: 'Data pembayaran gagal dimuat. Periksa koneksi internet, lalu coba lagi.', usang: false }
    : { data: null, error: 'Jawaban server tidak diterima. Tutup form ini dan periksa riwayatnya dulu sebelum mengulangi.', usang: true }
}

const tanggalPanjang = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const angka    = (v: string): string => v.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12)
const ribuan   = (v: string): string => (v ? Number(v).toLocaleString('id-ID') : '')
const samaIsi  = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every(x => b.has(x))

const Label = ({ untuk, children, catatan }: { untuk: string; children: ReactNode; catatan?: string }) => (
  <label htmlFor={untuk} style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#374151', marginBottom: '0.35rem' }}>
    {children}{catatan && <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}> ({catatan})</span>}
  </label>
)

const Peringatan = ({ children, ikon = <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} /> }: { children: ReactNode; ikon?: ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: '#FEF3C7', color: '#92400E', borderRadius: 10, padding: '0.65rem 0.9rem', marginBottom: '1rem', fontSize: '0.8rem', fontWeight: 600, lineHeight: 1.5 }}>
    {ikon}<span>{children}</span>
  </div>
)

const PESAN_SALDO = 'Saldo dana di halaman Pengeluaran ikut berubah. Kalau dananya sudah dipakai, saldonya bisa minus. Cek dulu sebelum melanjutkan.'

/** Satu sisi tabel Sebelum → Sesudah; yang berubah ditebalkan */
const Sisi = ({ beda, children }: { beda: boolean; children: ReactNode }) => (
  <div style={{ padding: '0.5rem 0.75rem', fontSize: '0.78rem', lineHeight: 1.5, color: beda ? '#1A2C4E' : '#64748B', fontWeight: beda ? 700 : 500, overflowWrap: 'anywhere', minWidth: 0 }}>
    {children}
  </div>
)

export const ModalEditPembayaran = ({ pembayaranId, siswa, onTutup }: {
  pembayaranId: string
  siswa:        { nama: string; nis: string | null; kelas: string; warna: string; inisial: string }
  /** `hasil` null = ditutup tanpa menyimpan; `usang` = data halaman perlu dimuat ulang */
  onTutup:      (hasil: HasilEdit | null, usang: boolean) => void
}) => {
  const [data,      setData]      = useState<DataEditPembayaran | null>(null)
  const [galatMuat, setGalatMuat] = useState('')
  const [coba,      setCoba]      = useState(0)

  const [dipilih, setDipilih] = useState<Set<string>>(new Set())
  const [jumlah,  setJumlah]  = useState('')
  const [tanggal, setTanggal] = useState('')
  // Metode lama di luar daftar tidak menyala sampai bendahara memilih salah satu
  const [metode,  setMetode]  = useState<MetodeBayar | null>(null)
  const [alasan,  setAlasan]  = useState('')

  const [menghapus, setMenghapus] = useState(false)
  const [menyimpan, setMenyimpan] = useState(false)
  const [galat,     setGalat]     = useState('')
  const [usang,     setUsang]     = useState(false)

  const kotakRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let batal = false
    const muat = async () => {
      const hasil = await panggil<DataEditPembayaran>(pembayaranId, 'GET')
      if (batal) return
      if (hasil.error !== null) { setGalatMuat(hasil.error); setUsang(hasil.usang); return }
      const d = hasil.data
      setData(d)
      setDipilih(new Set(d.awal.map(kunciUnit)))
      setJumlah(String(d.jumlah))
      setTanggal(d.tanggal)
      setMetode(metodeSah(d.metode) ? d.metode : null)
    }
    muat()
    return () => { batal = true }
  }, [pembayaranId, coba])

  // Daftarnya bisa panjang: langsung tampilkan bulan yang dibayar sekarang
  useEffect(() => {
    const kotak = kotakRef.current
    const baris = kotak?.querySelector<HTMLElement>('[data-dipilih="ya"]')
    if (kotak && baris) kotak.scrollTop = Math.max(0, baris.offsetTop - 8)
  }, [data])

  const awal     = useMemo(() => new Set((data?.awal ?? []).map(kunciUnit)), [data])
  const perBulan = useMemo(() => {
    const hasil = new Map<string, UnitEdit[]>()
    for (const u of data?.units ?? []) hasil.set(u.tagihan_id, [...(hasil.get(u.tagihan_id) ?? []), u])
    return [...hasil.values()]
  }, [data])

  const unitDipilih = (data?.units ?? []).filter(u => dipilih.has(kunciUnit(u)))
  const batas       = unitDipilih.reduce((s, u) => s + u.sisa, 0)
  const nilai       = Number(jumlah) || 0
  // Komponen dan jumlahnya sama: pembagian uang yang tercatat tidak dihitung ulang
  const isiTetap     = data !== null && nilai === data.jumlah && samaIsi(dipilih, awal)
  const tanggalBeda  = data !== null && tanggal !== data.tanggal
  const metodeBeda   = data !== null && metode !== null && metode !== data.metode
  const berubah      = data !== null && (!isiTetap || tanggalBeda || metodeBeda)
  const pembagian    = isiTetap ? [] : bagiPerUnit(unitDipilih, nilai)
  const tidakKebagian = isiTetap || nilai <= 0 ? [] : unitDipilih.filter(u => !pembagian.some(b => b.unit === u))
  const sesudah      = isiTetap ? data?.sebelum ?? [] : pembagian.map(b => ({ label: labelUnit(b.unit), jumlah: b.jumlah }))

  const tutup = () => { if (!menyimpan) onTutup(null, usang) }
  // Klik di luar atau Escape tidak membuang isian yang sudah diubah
  const tutupAman = () => { if (!berubah && !alasan.trim()) tutup() }
  const tutupAmanRef = useRef(tutupAman)
  useEffect(() => { tutupAmanRef.current = tutupAman })
  useEffect(() => {
    const tekan = (e: KeyboardEvent) => { if (e.key === 'Escape') tutupAmanRef.current() }
    document.addEventListener('keydown', tekan)
    return () => document.removeEventListener('keydown', tekan)
  }, [])

  const centang = (kunci: string, ya: boolean) => {
    setGalat('')
    setDipilih(lama => {
      const baru = new Set(lama)
      if (ya) baru.add(kunci)
      else baru.delete(kunci)
      return baru
    })
  }

  const simpan = async () => {
    if (!data || menyimpan) return
    const pesan = !berubah ? 'Belum ada yang diubah.'
      : !isiTetap && unitDipilih.length === 0 ? 'Centang dulu komponen yang dibayar.'
      : nilai <= 0 ? 'Isi jumlah yang dibayar.'
      : !isiTetap && nilai > batas ? `Jumlahnya melebihi sisa yang dicentang (${formatRupiah(batas)}).`
      : !tanggal ? 'Isi tanggal bayarnya.'
      : tanggalBeda && tanggal > tanggalWIB(new Date()) ? 'Tanggal bayar tidak boleh di masa depan.'
      : !metode ? 'Pilih metode pembayarannya.'
      : alasan.trim().length < MIN_ALASAN ? `Isi alasannya, paling sedikit ${MIN_ALASAN} huruf.`
      : ''
    if (pesan || !metode) { setGalat(pesan || 'Pilih metode pembayarannya.'); return }

    setMenyimpan(true)
    setGalat('')
    const hasil = await panggil<{ jumlahBaris: number }>(pembayaranId, 'PATCH', {
      versi:   data.versi,
      pilihan: isiTetap ? null : unitDipilih.map(u => ({ tagihan_id: u.tagihan_id, tagihan_item_id: u.tagihan_item_id })),
      batas:   isiTetap ? 0 : batas,
      jumlah:  nilai, tanggal, metode, alasan: alasan.trim(),
    })
    setMenyimpan(false)
    if (hasil.error !== null) { setGalat(hasil.error); setUsang(lama => lama || hasil.usang); return }
    onTutup({ aksi: 'ubah', tanggal, jumlahBaris: hasil.data.jumlahBaris }, true)
  }

  const hapus = async () => {
    if (!data || menyimpan) return
    if (alasan.trim().length < MIN_ALASAN) { setGalat(`Isi alasannya, paling sedikit ${MIN_ALASAN} huruf.`); return }
    setMenyimpan(true)
    setGalat('')
    const hasil = await panggil<{ jumlahBaris: number }>(pembayaranId, 'DELETE', { versi: data.versi, alasan: alasan.trim() })
    setMenyimpan(false)
    if (hasil.error !== null) { setGalat(hasil.error); setUsang(lama => lama || hasil.usang); return }
    onTutup({ aksi: 'hapus' }, true)
  }

  const daftarIsi = (isi: { label: string; jumlah: number }[]) => isi.length === 0 ? '—' : isi.map((s, i) => (
    <span key={i} style={{ display: 'block' }}>{s.label}{isi.length > 1 ? `: ${formatRupiah(s.jumlah)}` : ''}</span>
  ))

  const kotakAlasan = (contoh: string) => (
    <div style={{ marginBottom: '1rem' }}>
      <Label untuk="edit-alasan" catatan="wajib">Alasan</Label>
      <textarea id="edit-alasan" rows={2} value={alasan} maxLength={MAKS_ALASAN} disabled={menyimpan}
        onChange={e => { setAlasan(e.target.value); setGalat('') }} placeholder={contoh}
        style={{ ...sIsian, resize: 'none' }} />
      <div style={sKeterangan}>Disimpan di riwayat bersama nama Anda dan waktunya.</div>
    </div>
  )

  const kotakGalat = galat && (
    <div role="alert" style={{ background: '#FEE2E2', color: '#DC2626', borderRadius: 8, padding: '0.6rem 0.8rem', fontSize: '0.8rem', fontWeight: 600, marginBottom: '1rem' }}>{galat}</div>
  )

  const isiForm = (d: DataEditPembayaran) => (
    <>
      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#374151', marginBottom: '0.35rem' }}>Komponen yang dibayar</div>
      <div ref={kotakRef} style={{ position: 'relative', border: '1.5px solid #E2E8F0', borderRadius: 10, maxHeight: 260, overflowY: 'auto' }}>
        {perBulan.length === 0 && <div style={{ padding: '0.8rem 1rem', fontSize: '0.8rem', color: '#64748B' }}>Tidak ada komponen yang bisa dipilih.</div>}
        {perBulan.map((units, i) => (
          <div key={units[0].tagihan_id} data-dipilih={units.some(u => awal.has(kunciUnit(u))) ? 'ya' : undefined}
            style={{ borderTop: i > 0 ? '1px solid #F1F5F9' : 'none', padding: '0.55rem 1rem' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1A2C4E' }}>{labelBulan(units[0])}</div>
            {units.map(u => {
              const kunci = kunciUnit(u)
              return (
                <label key={kunci} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.35rem 0', cursor: 'pointer', fontSize: '0.85rem', color: '#374151' }}>
                  <input type="checkbox" checked={dipilih.has(kunci)} disabled={menyimpan} onChange={e => centang(kunci, e.target.checked)}
                    aria-label={labelUnit(u)} style={{ width: 16, height: 16, accentColor: '#1A2C4E', flexShrink: 0, cursor: 'pointer' }} />
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: u.warna ?? '#94A3B8', flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{u.nama_komponen ?? 'Seluruh tagihan'}</span>
                  <span style={{ fontWeight: 700, color: '#1A2C4E', whiteSpace: 'nowrap' }}>{formatRupiah(u.sisa)}</span>
                </label>
              )
            })}
          </div>
        ))}
      </div>
      <div style={{ ...sKeterangan, marginBottom: '1rem' }}>Angka di kanan = yang bisa dibayar kalau pembayaran ini belum dicatat.</div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.875rem', marginBottom: '1rem' }}>
        <div>
          <Label untuk="edit-jumlah">Jumlah dibayar</Label>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: '0.85rem', color: '#64748B', fontWeight: 600 }}>Rp</span>
            <input id="edit-jumlah" type="text" inputMode="numeric" autoComplete="off" value={ribuan(jumlah)} disabled={menyimpan}
              onChange={e => { setJumlah(angka(e.target.value)); setGalat('') }} style={{ ...sIsian, paddingLeft: 38 }} />
          </div>
          <div style={sKeterangan}>
            {unitDipilih.length === 0 ? 'Centang dulu komponen yang dibayar' : `Paling banyak ${formatRupiah(batas)}`}
            {batas > 0 && nilai !== batas && (
              <> &middot; <button type="button" disabled={menyimpan} onClick={() => { setJumlah(String(batas)); setGalat('') }} style={sTautan}>isi penuh</button></>
            )}
          </div>
        </div>
        <div>
          <Label untuk="edit-tanggal">Tanggal bayar</Label>
          <input id="edit-tanggal" type="date" value={tanggal} max={tanggalWIB(new Date())} disabled={menyimpan}
            onChange={e => { setTanggal(e.target.value); setGalat('') }} style={sIsian} />
        </div>
      </div>

      <div style={{ marginBottom: '1rem' }}>
        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#374151', marginBottom: '0.35rem' }}>Metode pembayaran</div>
        <PilihMetode nilai={metode} ubah={m => { setMetode(m); setGalat('') }} terkunci={menyimpan} />
        <div style={sKeterangan}>Kwitansi pembayaran ini ikut memakai metode yang baru.</div>
      </div>

      {kotakAlasan('Contoh: Salah pilih bulan, seharusnya SPP Juli')}

      {berubah && (
        <div role="group" aria-label="Ringkasan perubahan" style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, overflow: 'hidden', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', background: '#1A2C4E', color: '#fff', fontSize: '0.75rem', fontWeight: 700 }}>
            <span style={{ padding: '0.45rem 0.75rem' }}>Sebelum</span><span style={{ padding: '0.45rem 0.75rem' }}>Sesudah</span>
          </div>
          {([
            ['Untuk', !isiTetap, daftarIsi(d.sebelum), daftarIsi(sesudah)],
            ['Jumlah', nilai !== d.jumlah, formatRupiah(d.jumlah), formatRupiah(nilai)],
            ['Tanggal bayar', tanggalBeda, tanggalPanjang(d.tanggal), tanggal ? tanggalPanjang(tanggal) : '—'],
            ['Metode', metodeBeda, labelMetodeBayar(d.metode), labelMetodeBayar(metode ?? d.metode)],
          ] as const).map(([judul, beda, kiri, kanan]) => (
            <div key={judul} style={{ borderTop: '1px solid #F1F5F9' }}>
              <div style={{ padding: '0.45rem 0.75rem 0', fontSize: '0.68rem', fontWeight: 700, color: '#94A3B8' }}>{judul}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <Sisi beda={false}>{kiri}</Sisi><Sisi beda={beda}>{kanan}</Sisi>
              </div>
            </div>
          ))}
        </div>
      )}

      {tidakKebagian.length > 0 && (
        <Peringatan>Jumlahnya tidak cukup untuk {tidakKebagian.map(labelUnit).join(', ')}, jadi tidak ikut dibayar. Uangnya dibagi mulai dari bulan terlama.</Peringatan>
      )}
      {berubah && <Peringatan>{PESAN_SALDO}</Peringatan>}
      {kotakGalat}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
        <button type="button" disabled={menyimpan} onClick={() => { setMenghapus(true); setGalat('') }} className="fp-tekan" style={{ ...sTombol, background: '#fff', color: '#B91C1C', border: '1.5px solid #FECACA', marginRight: 'auto' }}>
          <Trash2 size={14} /> Hapus
        </button>
        <button type="button" disabled={menyimpan} onClick={tutup} className="fp-tekan" style={sTombolBiasa}>Batal</button>
        {/* Tetap bisa diklik saat isiannya kurang, supaya yang kurang disebutkan */}
        <button type="button" disabled={menyimpan} onClick={() => { void simpan() }} className="fp-tekan" style={{ ...sTombolUtama, opacity: menyimpan ? 0.6 : 1 }}>
          {menyimpan ? 'Menyimpan…' : 'Simpan perubahan'}
        </button>
      </div>
    </>
  )

  const isiTercatat = (d: DataEditPembayaran) => (
    <div style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: '0.85rem', color: '#374151', lineHeight: 1.6 }}>
      <strong style={{ color: '#1A2C4E' }}>{formatRupiah(d.jumlah)}</strong>, dibayar {tanggalPanjang(d.tanggal)} · {labelMetodeBayar(d.metode)}
      <div style={{ fontSize: '0.8rem', color: '#64748B' }}>{daftarIsi(d.sebelum)}</div>
    </div>
  )

  const isiHapus = (d: DataEditPembayaran) => (
    <>
      {isiTercatat(d)}
      <Peringatan>Pembayaran ini akan dihapus, jadi {formatRupiah(d.jumlah)} di atas kembali belum dibayar. Kalau salah siswa, catat lagi pada siswa yang benar sesudah dihapus.</Peringatan>
      <Peringatan>{PESAN_SALDO}</Peringatan>
      {kotakAlasan('Contoh: Tercatat dua kali')}
      {kotakGalat}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'flex-end' }}>
        <button type="button" disabled={menyimpan} onClick={() => { setMenghapus(false); setGalat('') }} className="fp-tekan" style={sTombolBiasa}>Kembali</button>
        <button type="button" disabled={menyimpan} onClick={() => { void hapus() }} className="fp-tekan" style={{ ...sTombolUtama, background: '#B91C1C', borderColor: '#B91C1C', opacity: menyimpan ? 0.6 : 1 }}>
          <Trash2 size={14} /> {menyimpan ? 'Menghapus…' : 'Ya, hapus'}
        </button>
      </div>
    </>
  )

  const isi = (): ReactNode => {
    if (galatMuat) {
      return (
        <div role="alert" style={{ textAlign: 'center', padding: '1rem 0' }}>
          <div style={{ fontSize: '0.85rem', color: '#DC2626', fontWeight: 600, lineHeight: 1.5, marginBottom: '1rem' }}>{galatMuat}</div>
          <button type="button" onClick={() => { setGalatMuat(''); setCoba(n => n + 1) }} className="fp-tekan" style={{ ...sTombolUtama, margin: '0 auto' }}>Coba lagi</button>
        </div>
      )
    }
    if (!data) {
      return (
        <div aria-busy="true">
          <span role="status" className="skeleton-sr">Memuat pembayaran…</span>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#374151', marginBottom: '0.35rem' }}>Komponen yang dibayar</div>
          <div style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '0.55rem 1rem', marginBottom: '1rem' }}>
            {[0, 1, 2, 3].map(i => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0' }}>
                <BlokTeks lebar={giliran([130, 100, 150], i)} ukuran="0.85rem" /><BlokTeks lebar={84} ukuran="0.85rem" />
              </div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.875rem' }}>
            {['Jumlah dibayar', 'Tanggal bayar'].map(l => (
              <div key={l} style={{ fontSize: '0.8rem', fontWeight: 700, color: '#374151' }}>{l}<BlokTeks lebar={150} ukuran="1.6rem" /></div>
            ))}
          </div>
        </div>
      )
    }
    if (data.terkunci) {
      return (
        <>
          <Peringatan ikon={<Lock size={15} style={{ flexShrink: 0, marginTop: 2 }} />}>{data.terkunci}</Peringatan>
          {isiTercatat(data)}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" onClick={tutup} className="fp-tekan" style={sTombolBiasa}>Tutup</button>
          </div>
        </>
      )
    }
    return menghapus ? isiHapus(data) : isiForm(data)
  }

  return (
    <div onClick={tutupAman}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(18,47,102,0.45)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div role="dialog" aria-modal="true" aria-labelledby="judul-edit-pembayaran" className="pg-muncul" onClick={e => e.stopPropagation()}
        style={{ position: 'relative', background: '#fff', borderRadius: 16, width: '100%', maxWidth: 540, maxHeight: '90vh', overflowY: 'auto', padding: '1.5rem', boxShadow: '0 24px 64px rgba(18,47,102,0.22)' }}>

        <button type="button" onClick={tutup} disabled={menyimpan} aria-label="Tutup" autoFocus className="fp-tekan"
          style={{ position: 'absolute', top: '1.25rem', right: '1.25rem', background: '#F1F5F9', border: 'none', borderRadius: 8, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}>
          <X size={17} />
        </button>

        <div id="judul-edit-pembayaran" style={{ fontWeight: 800, fontSize: '1rem', color: '#1A2C4E', marginBottom: '1rem', paddingRight: '2.5rem' }}>
          {menghapus ? 'Hapus Pembayaran' : 'Edit Pembayaran'}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 1rem', background: '#F8FAFC', border: '1.5px solid #E2E8F0', borderRadius: 10, marginBottom: '1rem' }}>
          <div style={{ width: 38, height: 38, borderRadius: '50%', background: siswa.warna, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.8rem', color: '#fff', flexShrink: 0 }}>
            {siswa.inisial}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '0.875rem', color: '#1A2C4E', overflowWrap: 'anywhere' }}>{siswa.nama}</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{siswa.kelas}{siswa.nis ? ` • NIS ${siswa.nis}` : ''}</div>
          </div>
        </div>

        {isi()}
      </div>
    </div>
  )
}

const sIsian: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', border: '1.5px solid #E2E8F0', borderRadius: 10,
  fontSize: '0.875rem', fontFamily: 'inherit', color: '#0F172A', background: '#fff',
}
const sKeterangan: CSSProperties = { fontSize: '0.7rem', color: '#64748B', marginTop: '0.25rem', lineHeight: 1.5 }
const sTautan: CSSProperties = {
  background: 'none', border: 'none', padding: 0, fontSize: 'inherit', fontWeight: 700, color: '#1A2C4E',
  textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit',
}
const sTombol: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10,
  padding: '0.6rem 1.1rem', fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
}
const sTombolBiasa: CSSProperties = { ...sTombol, background: '#fff', color: '#374151', border: '1.5px solid #E2E8F0' }
const sTombolUtama: CSSProperties = { ...sTombol, background: '#1A2C4E', color: '#fff', border: '1.5px solid #1A2C4E' }
