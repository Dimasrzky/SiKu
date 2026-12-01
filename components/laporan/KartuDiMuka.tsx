import { CalendarPlus } from 'lucide-react'
import type { RingkasDiMuka } from '@/lib/bayarDiMuka'
import { BULAN_PANJANG, formatRupiah as fmt } from '@/lib/formatLaporan'
import { sKartu, sJudulPanel, sSubjudulPanel } from './gayaLaporan'

/**
 * Pembayaran untuk bulan yang belum tiba (lib/bayarDiMuka), per bulan yang dibayar — sama
 * di semua level laporan, dan hanya tampil kalau ada. Di level siswa jumlah siswanya
 * selalu satu, jadi tidak disebut.
 */
export const KartuDiMuka = ({ data, satuSiswa = false }: { data: RingkasDiMuka; satuSiswa?: boolean }) => {
  if (data.total <= 0) return null
  return (
    <section aria-label="Dibayar di muka" style={{ ...sKartu, marginBottom: '0.9rem' }}>
      <div style={{ ...sJudulPanel, display: 'flex', alignItems: 'center', gap: 8 }}>
        <CalendarPlus size={17} color="#1E40AF" aria-hidden /> Dibayar di muka
      </div>
      <div style={sSubjudulPanel}>
        Uang untuk bulan yang belum tiba. Sudah masuk total pemasukan, tetapi belum memengaruhi pelunasan, tunggakan, dan status siswa
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums' }}>
        <thead>
          <tr style={{ color: '#64748B', textAlign: 'left' }}>
            <th style={{ padding: '0.35rem 0', fontWeight: 600 }}>Bulan yang dibayar</th>
            {!satuSiswa && <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600, textAlign: 'right' }}>Siswa</th>}
            <th style={{ padding: '0.35rem 0', fontWeight: 600, textAlign: 'right' }}>Diterima</th>
          </tr>
        </thead>
        <tbody>
          {data.bulan.map(b => (
            <tr key={`${b.tahun}-${b.bulan}`} style={{ borderTop: '1px solid #F1F5F9', color: '#374151' }}>
              <td style={{ padding: '0.45rem 0' }}>{BULAN_PANJANG[b.bulan]} {b.tahun}</td>
              {!satuSiswa && <td style={{ padding: '0.45rem 0.5rem', textAlign: 'right' }}>{b.siswa}</td>}
              <td style={{ padding: '0.45rem 0', textAlign: 'right', fontWeight: 600, color: '#0F172A' }}>{fmt(b.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: '1.5px solid #CBD5E1', fontWeight: 800, color: '#0F172A' }}>
            <td style={{ padding: '0.5rem 0' }}>Total</td>
            {/* Satu siswa bisa membayar beberapa bulan, jadi bukan jumlah kolomnya */}
            {!satuSiswa && <td style={{ padding: '0.5rem', textAlign: 'right' }}>{data.siswa} siswa</td>}
            <td style={{ padding: '0.5rem 0', textAlign: 'right' }}>{fmt(data.total)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  )
}
