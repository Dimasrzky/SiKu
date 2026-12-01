import type { CSSProperties } from 'react'
import { AlertTriangle } from 'lucide-react'
import { bukanBulanan } from '@/lib/hitungUlangTagihan'

// Peringatan komponen sekali bayar / per semester yang ada di paket kelas (keputusan user
// 1 Des 2026): komponen paket ditagihkan ke seluruh kelas, termasuk yang dimasukkan sesudah
// tagihan terbit. Komponen yang sebenarnya untuk siswa pindahan atau tunggakan tahun lalu
// pernah dimasukkan ke paket, dan akan tertagih ke semua siswanya.

/** "A", "A dan B", "A, B, dan C" */
const gabungNama = (nama: string[]): string =>
  nama.length <= 1 ? nama.join('') : nama.length === 2 ? nama.join(' dan ') : `${nama.slice(0, -1).join(', ')}, dan ${nama[nama.length - 1]}`

export const PeringatanKomponenPaket = ({ komponen, asal, style }: {
  komponen: { nama: string; jenis: string }[]
  /** `individu` = komponennya sedang di-assign ke siswa tertentu, padahal ada di paket `kelas` */
  asal:     { jenis: 'paket' } | { jenis: 'individu'; kelas: string[] }
  style?:   CSSProperties
}) => {
  const kena = komponen.filter(k => bukanBulanan(k.jenis))
  if (kena.length === 0) return null
  const semester = kena.filter(k => k.jenis === 'per_semester').map(k => k.nama)
  const sekali   = kena.filter(k => k.jenis === 'sekali_bayar').map(k => k.nama)
  const siapa    = asal.jenis === 'paket' ? 'semua siswa di kelas paket ini' : `semua siswa kelas ${gabungNama(asal.kelas)}`

  return (
    <div role="note" style={{ display: 'flex', gap: 10, background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 8, padding: '0.65rem 0.85rem', fontSize: '0.8rem', color: '#92400E', lineHeight: 1.55, ...style }}>
      <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
      <div>
        {asal.jenis === 'individu' && <div><strong>{gabungNama(kena.map(k => k.nama))}</strong> juga ada di paket kelas, jadi bukan hanya untuk siswa yang dipilih:</div>}
        {semester.length > 0 && (
          <div><strong>{gabungNama(semester)}</strong> ditagihkan ke {siapa}, lalu <strong>ditagih lagi setiap semester</strong>.</div>
        )}
        {sekali.length > 0 && (
          <div><strong>{gabungNama(sekali)}</strong> ditagihkan ke {siapa}, sekali setiap tahun ajaran.</div>
        )}
        <div style={{ marginTop: 4 }}>
          {asal.jenis === 'paket'
            ? 'Siswa yang belum ditagih akan ditagih mulai tagihan berikutnya. Untuk siswa tertentu saja, pakai Komponen Individu. Untuk tunggakan lama, pakai Input Tunggakan di Tagihan Aktif.'
            : 'Kalau hanya untuk siswa tertentu, keluarkan dulu komponennya dari Paket per Kelas sebelum tagihan bulan berikutnya terbit.'}
        </div>
      </div>
    </div>
  )
}
