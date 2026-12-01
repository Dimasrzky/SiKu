'use client'

import { DropdownFilter } from '@/components/laporan/DropdownFilter'
import { FilterPeriode } from '@/components/laporan/FilterPeriode'
import { SEMUA_WAKTU } from '@/lib/periodePembayaran'
import type { FilterPembayaranState } from '@/lib/useFilterPembayaran'

/**
 * Tombol "Filter Periode" halaman Pembayaran, rupa yang sama dengan Laporan. Tombol ×
 * mengembalikannya ke bulan berjalan. Tautan yang membawa periode lain mulai terbuka.
 */
export const FilterPembayaran = ({ filter, idAktif, saatGanti }: {
  filter:    FilterPembayaranState
  idAktif:   string | null
  /** Dipanggil setiap periodenya diganti, mis. kembali ke halaman pertama tabel */
  saatGanti: () => void
}) => {
  const { daftarTA, taTerpilih, pilihan, periode, bawaan } = filter
  const semua = periode.value === SEMUA_WAKTU.value

  return (
    <FilterPeriode terbukaAwal={!bawaan} onTutup={() => { saatGanti(); filter.reset() }}>
      {taTerpilih && (
        <DropdownFilter
          judul="Tahun ajaran"
          nilai={semua ? SEMUA_WAKTU.value : taTerpilih.id}
          pilihan={[
            // Hanya tampil selama periodenya "Semua waktu", yang tidak terikat tahun ajaran
            ...(semua ? [{ value: SEMUA_WAKTU.value, label: 'Semua' }] : []),
            ...daftarTA.map(ta => ({ value: ta.id, label: ta.nama, sublabel: ta.id === idAktif ? 'Aktif' : 'Arsip' })),
          ]}
          onPilih={id => {
            if (id === SEMUA_WAKTU.value) return
            saatGanti()
            filter.gantiTA(id)
          }}
        />
      )}
      <DropdownFilter
        judul="Periode"
        nilai={periode.value}
        pilihan={pilihan.map(p => ({ value: p.value, label: p.label }))}
        onPilih={nilai => { saatGanti(); filter.gantiPeriode(nilai) }}
      />
    </FilterPeriode>
  )
}
