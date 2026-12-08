import type { ReactNode } from 'react'
import { ArrowRightLeft, GraduationCap, UserX } from 'lucide-react'
import { LABEL_ALUMNI, type JenisAlumni } from '@/lib/keluarSiswa'

// Lencana siswa nonaktif — Alumni (lulus), Pindah, atau Keluar (lib/keluarSiswa). Warnanya
// sama dengan lencana status di halaman Alumni, supaya satu siswa terbaca sama di mana pun.

const GAYA: Record<JenisAlumni, { latar: string; teks: string; garis: string; Ikon: typeof GraduationCap }> = {
  lulus:  { latar: '#EDE9FE', teks: '#6D28D9', garis: '#DDD6FE', Ikon: GraduationCap },
  pindah: { latar: '#FEF3C7', teks: '#92400E', garis: '#FDE68A', Ikon: ArrowRightLeft },
  keluar: { latar: '#FEE2E2', teks: '#DC2626', garis: '#FECACA', Ikon: UserX },
}

/**
 * `ukuran` kecil = penanda di samping nama; sedang = isi kolom Kelas (berbingkai, boleh
 * diikuti kelas terakhir lewat `children`).
 */
export function LencanaAlumni({ jenis, ukuran = 'kecil', children }: {
  jenis:     JenisAlumni
  ukuran?:   'kecil' | 'sedang'
  children?: ReactNode
}) {
  const g = GAYA[jenis]
  const sedang = ukuran === 'sedang'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: sedang ? 5 : 3, whiteSpace: 'nowrap',
      background: g.latar, color: g.teks, fontWeight: 700,
      ...(sedang
        ? { border: `1.5px solid ${g.garis}`, borderRadius: 8, padding: '3px 10px', fontSize: '0.75rem' }
        : { borderRadius: 10, padding: '1px 7px', fontSize: '0.66rem' }),
    }}>
      <g.Ikon size={sedang ? 13 : 11} aria-hidden="true" />
      {LABEL_ALUMNI[jenis]}
      {children}
    </span>
  )
}
