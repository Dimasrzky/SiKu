import { useMemo } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { periodeBulanIni, pilihanPeriodeBayar, SEMUA_WAKTU } from './periodePembayaran'
import type { TahunAjaranLaporan } from './useDataLaporan'

// Filter periode halaman Pembayaran, disimpan di URL (?ta=&periode=) supaya tetap ada saat
// halaman dimuat ulang. Pemakainya wajib berada di bawah <Suspense> (useSearchParams).

/**
 * `daftarTA` = tahun ajaran aktif lebih dulu, lalu arsip. `abaikan` = selalu periode
 * bawaan: dipakai saat menampilkan riwayat satu siswa, yang filternya disembunyikan.
 */
export function useFilterPembayaran(daftarTA: TahunAjaranLaporan[], sekarang: Date, abaikan: boolean) {
  const router       = useRouter()
  const pathname     = usePathname()
  const searchParams = useSearchParams()

  const idTA         = abaikan ? null : searchParams.get('ta')
  const nilaiPeriode = abaikan ? null : searchParams.get('periode')

  const taTerpilih = daftarTA.find(ta => ta.id === idTA) ?? daftarTA[0] ?? null
  const utama      = taTerpilih === (daftarTA[0] ?? null)
  const pilihan    = useMemo(() => pilihanPeriodeBayar(taTerpilih, utama, sekarang), [taTerpilih, utama, sekarang])

  // Nilai kosong atau tidak dikenal: bulan berjalan, atau setahun penuh untuk arsip
  const nilaiBawaan = utama ? periodeBulanIni(sekarang).value : 'tahun'
  const periode = pilihan.find(p => p.value === nilaiPeriode)
    ?? pilihan.find(p => p.value === nilaiBawaan)
    ?? SEMUA_WAKTU

  const ganti = (ubah: { ta: string | null; periode: string | null }) => {
    const params = new URLSearchParams(searchParams.toString())
    for (const [kunci, nilai] of Object.entries(ubah)) {
      if (nilai === null) params.delete(kunci)
      else params.set(kunci, nilai)
    }
    const qs = params.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }

  return {
    daftarTA, taTerpilih, pilihan, periode,
    /** Periode bawaan halaman: bulan berjalan */
    bawaan: utama && periode.value === nilaiBawaan,
    // Bulan-bulan tahun ajaran lain tidak berlaku lagi, jadi periodenya setahun penuh
    gantiTA:      (id: string) => ganti({ ta: id, periode: 'tahun' }),
    // Semua waktu mencakup semua tahun ajaran, jadi pilihan tahun ajarannya dilepas
    gantiPeriode: (nilai: string) => ganti({ ta: nilai === SEMUA_WAKTU.value || utama ? null : taTerpilih?.id ?? null, periode: nilai }),
    reset:        () => ganti({ ta: null, periode: null }),
  }
}

export type FilterPembayaranState = ReturnType<typeof useFilterPembayaran>
