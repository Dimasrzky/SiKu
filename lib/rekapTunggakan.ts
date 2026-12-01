import { BULAN_PANJANG } from './formatLaporan'
import { periodeIndex } from './komponenTagihan'

// Isi unduhan Laporan Tunggakan (permintaan user 2 Des 2026): satu baris per siswa, berisi
// total semua tunggakannya dan bulan-bulannya digabung — bukan satu baris per bulan.

export interface TunggakanBulanan {
  siswa_id: string
  bulan:    number
  tahun:    number
  sisa:     number
  /** Sisa tiap kolom komponen; kosong kalau tidak dipisah per komponen */
  perKolom: number[]
}

export interface RekapTunggakan {
  siswa_id: string
  /** Bulan-bulan yang menunggak, mis. "Juli-November 2026" */
  periode:  string
  total:    number
  perKolom: number[]
}

/**
 * Bulan berurutan digabung; bulan di antaranya yang tidak menunggak memisahkannya, jadi
 * tidak pernah tersebut. Tahun cukup ditulis sekali untuk bulan-bulan di tahun yang sama:
 * "Juli-November 2026", "Juli, September-November 2026", "Juni 2025, Juli 2026",
 * "Desember 2026 - Februari 2027". Memakai "-" biasa supaya PDF dan Excel sama.
 */
export function labelPeriodeTunggakan(bulan: { bulan: number; tahun: number }[]): string {
  const urut = [...new Map(bulan.map(m => [periodeIndex(m.bulan, m.tahun), m]))].sort((a, b) => a[0] - b[0])

  type Rentang = { awal: { bulan: number; tahun: number }; akhir: { bulan: number; tahun: number }; indeks: number }
  const rentang: Rentang[] = []
  for (const [indeks, m] of urut) {
    const r = rentang[rentang.length - 1]
    if (r && indeks === r.indeks + 1) { r.akhir = m; r.indeks = indeks }
    else rentang.push({ awal: m, akhir: m, indeks })
  }

  const setahun = (r: Rentang) => r.awal.tahun === r.akhir.tahun
  return rentang.map((r, i) => {
    const awal = BULAN_PANJANG[r.awal.bulan], akhir = BULAN_PANJANG[r.akhir.bulan]
    if (!setahun(r)) return `${awal} ${r.awal.tahun} - ${akhir} ${r.akhir.tahun}`
    const nama   = r.awal.bulan === r.akhir.bulan ? awal : `${awal}-${akhir}`
    const lanjut = rentang[i + 1]
    return lanjut && setahun(lanjut) && lanjut.awal.tahun === r.awal.tahun ? nama : `${nama} ${r.awal.tahun}`
  }).join(', ')
}

/** Gabungkan tunggakan tiap bulan menjadi satu baris per siswa */
export function rekapTunggakanPerSiswa(rows: TunggakanBulanan[]): RekapTunggakan[] {
  const perSiswa = new Map<string, TunggakanBulanan[]>()
  for (const r of rows) {
    const daftar = perSiswa.get(r.siswa_id)
    if (daftar) daftar.push(r)
    else perSiswa.set(r.siswa_id, [r])
  }
  return [...perSiswa].map(([siswa_id, daftar]) => ({
    siswa_id,
    periode:  labelPeriodeTunggakan(daftar),
    total:    daftar.reduce((s, r) => s + r.sisa, 0),
    perKolom: daftar[0].perKolom.map((_, i) => daftar.reduce((s, r) => s + r.perKolom[i], 0)),
  }))
}
