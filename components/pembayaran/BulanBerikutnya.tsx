'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import { CalendarPlus, ChevronRight } from 'lucide-react'
import type { BulanDiMuka, PembayaranDiMuka } from '@/lib/bayarDiMuka'
import { formatRupiah } from '@/lib/formatLaporan'
import { labelBulan } from '@/lib/tunggakanAwal'
import { sisaTagihan } from '@/lib/tagihanTertagih'
import { BlokTeks, giliran } from '@/components/skeleton/Blok'

// Panel "Bayar bulan berikutnya" di modal Catat Pembayaran (aturannya di lib/bayarDiMuka):
// bulan sesudah bulan berjalan sampai akhir tahun ajaran. Tertutup di awal — sebagian besar
// pembayaran hanya untuk bulan ini atau sebelumnya.

const BIRU = '#1E40AF'

const tanggal = (iso: string): string =>
  new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })

export const BulanBerikutnya = ({ status, bulan, tanpaPaket, buka, ubahBuka, muatUlang, tombolSemua, pilihan, batalkan, terkunci }: {
  status:      'memuat' | 'siap' | 'gagal'
  bulan:       BulanDiMuka[]
  tanpaPaket:  boolean
  buka:        boolean
  ubahBuka:    () => void
  muatUlang:   () => void
  /** Pilih / kosongkan beberapa bulan sekaligus */
  tombolSemua: (bulan: BulanDiMuka[]) => ReactNode
  /** Centang komponen satu bulan, sama dengan tagihan lain di modal */
  pilihan:     (t: BulanDiMuka) => ReactNode
  /** Pesan galat, atau null kalau berhasil */
  batalkan:    (p: PembayaranDiMuka) => Promise<string | null>
  /** Sedang menyimpan pembayaran */
  terkunci:    boolean
}) => {
  const [diminta,     setDiminta]     = useState('')
  const [membatalkan, setMembatalkan] = useState(false)
  const [galat,       setGalat]       = useState('')

  // Akhir tahun ajaran: tidak ada bulan yang bisa dibayar di muka
  if (status === 'siap' && bulan.length === 0 && !tanpaPaket) return null

  const rentang = bulan.length === 0 ? ''
    : bulan.length === 1 ? labelBulan(bulan[0])
    : `${labelBulan(bulan[0])} – ${labelBulan(bulan[bulan.length - 1])}`
  const dibayar = bulan.reduce((s, b) => s + b.terbayar, 0)

  const jalankanBatal = async (p: PembayaranDiMuka) => {
    setMembatalkan(true)
    setGalat('')
    const pesan = await batalkan(p)
    setMembatalkan(false)
    if (pesan) setGalat(pesan)
    else setDiminta('')
  }

  const barisPembayaran = (b: BulanDiMuka, p: PembayaranDiMuka) => (
    <div key={p.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.25rem 0.75rem', padding: '0.35rem 1rem 0.35rem 2.6rem', fontSize: '0.72rem', color: '#475569' }}>
      <span>Dibayar {formatRupiah(p.jumlah)} &middot; {tanggal(p.tanggal_bayar)}</span>
      {!p.bisaBatal ? <span style={{ color: '#94A3B8' }}>Dari wali</span>
        : diminta !== p.id ? (
          <button type="button" disabled={terkunci || membatalkan} onClick={() => { setDiminta(p.id); setGalat('') }}
            aria-label={`Batalkan pembayaran ${labelBulan(b)} ${formatRupiah(p.jumlah)}`} style={{ ...sTautan, color: '#B91C1C' }}>
            Batalkan
          </button>
        ) : (
          <span role="alert" style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, color: '#B91C1C', fontWeight: 600 }}>
            Hapus pembayaran ini?
            <button type="button" disabled={membatalkan} onClick={() => { void jalankanBatal(p) }} style={{ ...sTautan, color: '#B91C1C' }}>
              {membatalkan ? 'Membatalkan…' : 'Ya, hapus'}
            </button>
            <button type="button" disabled={membatalkan} onClick={() => setDiminta('')} style={{ ...sTautan, color: '#475569' }}>Tidak</button>
          </span>
        )}
    </div>
  )

  return (
    <section aria-label="Bayar bulan berikutnya" style={{ border: '1.5px solid #BFDBFE', borderRadius: 10, marginBottom: '1rem', overflow: 'hidden' }}>
      <button type="button" onClick={ubahBuka} aria-expanded={buka} style={sKepala}>
        <CalendarPlus size={17} color={BIRU} style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
          <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: 700, color: BIRU }}>Bayar bulan berikutnya</span>
          <span style={{ display: 'block', fontSize: '0.72rem', color: '#64748B', marginTop: 1 }}>
            {status === 'memuat' ? 'Memuat bulan berikutnya…'
              : status === 'gagal' ? 'Gagal dimuat'
              : rentang ? `${rentang}${dibayar > 0 ? ` · sudah dibayar ${formatRupiah(dibayar)}` : ''}` : 'Kelas siswa belum punya paket'}
          </span>
        </span>
        <ChevronRight size={16} color={BIRU} style={{ flexShrink: 0, transition: 'transform 200ms ease', transform: buka ? 'rotate(90deg)' : 'none' }} />
      </button>

      {buka && (
        <div style={{ borderTop: '1.5px solid #BFDBFE' }}>
          {status === 'memuat' && (
            <div aria-busy="true" style={{ padding: '0.5rem 1rem' }}>
              <span role="status" className="skeleton-sr">Memuat bulan berikutnya…</span>
              {[0, 1, 2].map(i => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.45rem 0' }}>
                  <BlokTeks lebar={giliran([120, 104, 112], i)} ukuran="0.85rem" /><BlokTeks lebar={80} ukuran="0.85rem" />
                </div>
              ))}
            </div>
          )}

          {status === 'gagal' && (
            <div role="alert" style={{ padding: '0.8rem 1rem', fontSize: '0.8rem', color: '#B91C1C' }}>
              Bulan berikutnya gagal dimuat. Tagihan lain tetap bisa dibayar.{' '}
              <button type="button" onClick={muatUlang} style={{ ...sTautan, color: '#B91C1C' }}>Coba lagi</button>
            </div>
          )}

          {status === 'siap' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.3rem 0.75rem', padding: '0.6rem 1rem', fontSize: '0.72rem', color: '#64748B', lineHeight: 1.5 }}>
                <span style={{ flex: '1 1 220px' }}>
                  {tanpaPaket
                    ? 'Kelas siswa ini belum masuk paket, jadi bulan yang belum punya tagihan belum bisa dibayar.'
                    : 'Boleh pilih bulan mana saja dan boleh dicicil. Sisanya baru ditagih saat bulannya tiba.'}
                </span>
                {tombolSemua(bulan)}
              </div>
              {galat && <div role="alert" style={{ padding: '0 1rem 0.6rem', fontSize: '0.78rem', fontWeight: 600, color: '#B91C1C' }}>{galat}</div>}
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                {bulan.map(b => {
                  const sisa = sisaTagihan(b)
                  return (
                    <div key={b.id} style={{ borderTop: '1px solid #DBEAFE', paddingBottom: b.pembayaran.length > 0 ? '0.3rem' : 0 }}>
                      <div style={{ padding: '0.55rem 1rem 0', fontSize: '0.8rem', fontWeight: 700, color: BIRU }}>
                        {labelBulan(b)}
                        {b.terbayar > 0 && (
                          <span style={{ fontWeight: 600, color: sisa === 0 ? '#15803D' : '#B45309' }}>
                            {' '}&middot; {sisa === 0 ? 'sudah dibayar' : `sisa ${formatRupiah(sisa)}`}
                          </span>
                        )}
                      </div>
                      {pilihan(b)}
                      {b.pembayaran.map(p => barisPembayaran(b, p))}
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}

const sKepala: CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.7rem 1rem',
  background: '#EFF6FF', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
}
const sTautan: CSSProperties = {
  background: 'none', border: 'none', padding: 0, fontSize: '0.72rem', fontWeight: 700,
  textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit',
}
