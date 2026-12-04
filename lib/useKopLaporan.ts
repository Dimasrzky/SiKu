import { useCallback, useState } from 'react'
import { judulBelumLengkap, muatKopLaporan, pesanKopBelumLengkap, type DataKop, type JenisKop } from './kopLaporan'

// Pemeriksaan kop sebelum setiap unduhan laporan (PDF dan Excel) dan kwitansi. Isian kop
// dibaca ulang dari database tiap kali tombol diklik, jadi perubahan di Pengaturan
// langsung berlaku tanpa memuat ulang halaman.

export interface PesanKop {
  judul: string
  teks:  string
  /** Tampilkan tombol ke Pengaturan — hanya kalau penyebabnya isian yang kosong */
  kePengaturan: boolean
}

export function useKopLaporan(sekolahId: string | null | undefined) {
  const [pesanKop, setPesanKop] = useState<PesanKop | null>(null)

  /** Kop lengkap, atau null setelah menampilkan pop up penyebabnya. PDF juga memeriksa
   *  isian tanda tangan; kwitansi hanya kota dan nama bendahara. */
  const siapkanKop = useCallback(async (format: JenisKop): Promise<DataKop | null> => {
    if (!sekolahId) return null
    const hasil = await muatKopLaporan(sekolahId, format)
    if (hasil.error !== null) {
      setPesanKop({ judul: `Kop ${format === 'kwitansi' ? 'Kwitansi' : 'Laporan'} Gagal Dimuat`, teks: hasil.error, kePengaturan: false })
      return null
    }
    if (!hasil.data.kop) {
      setPesanKop({ judul: judulBelumLengkap(hasil.data.kurang, format), teks: pesanKopBelumLengkap(hasil.data.kurang, format), kePengaturan: true })
      return null
    }
    return hasil.data.kop
  }, [sekolahId])

  const tutupPesanKop = useCallback(() => setPesanKop(null), [])

  return { siapkanKop, pesanKop, tutupPesanKop }
}
