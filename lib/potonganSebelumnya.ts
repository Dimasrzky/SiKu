import { potonganPerKomponen, type PotonganBeasiswa } from './hitungUlangTagihan'
import { rincianKomponen, type ItemRincian } from './rincianKomponen'

// Potongan (beasiswa / potongan personal) untuk tagihan bulan-bulan SEBELUMNYA yang belum
// lunas — masukan bendahara, keputusan user 1 Des 2026. Dana Pendidikan yang sudah ditagih
// di November tetap ditagih penuh walau potongannya disimpan di Desember, dan tidak ada
// tagihan lain yang memuatnya, jadi potongannya tidak pernah terpakai.
//
// Aturannya:
// - Tidak pernah masuk sendiri (lihat lib/hitungUlangTagihan, keputusan 2 Okt 2026): sesudah
//   potongan disimpan, bendahara memilih sendiri komponen mana yang ikut dipotong. Yang
//   sekali bayar / per semester tercentang di awal, yang rutin (SPP) tidak.
// - Hanya menurunkan harga. Potongan yang diperkecil, dihapus, atau berakhir tidak menaikkan
//   lagi tagihan bulan lalu.
// - Harga tidak pernah turun di bawah yang sudah dibayar.
// - Terkunci: rincian atau pembayarannya tidak utuh per komponen, ada bukti transfer yang
//   menunggu verifikasi, atau wali sedang membayar online — nominalnya sudah dipakai.
// - Tunggakan dari Input Tunggakan tidak ikut: nominalnya sudah berupa sisa utang.
//
// Berkas ini dipakai browser dan server — jangan mengimpor apa pun yang khusus server.

/** Satu komponen di tagihan bulan sebelumnya yang harganya bisa turun */
export interface BarisPotongan {
  tagihan_item_id: string
  tagihan_id:      string
  siswa_id:        string
  siswa_nama:      string
  kelas_nama:      string | null
  bulan:           number
  tahun:           number
  nama_komponen:   string
  jenis:           string
  /** Harga komponen sekarang, sesudah potongan yang sudah tercatat */
  harga:           number
  hargaBaru:       number
  terbayar:        number
  /** Alasan tidak bisa dipotong; null kalau bisa */
  terkunci:        string | null
  /** Dipotong potongan berentang bulan (lib/masaPotongan) — tercentang sejak awal, juga SPP */
  dariRentang:     boolean
}

/** Batasi pemeriksaan ke potongan yang baru disimpan; kosong = semua siswa berpotongan */
export interface SaringPotongan {
  siswa_ids?:    string[]
  komponen_ids?: string[]
}

/** `harga_baru` = yang dilihat bendahara; ditolak kalau sejak itu sudah berubah */
export interface PilihanPotongan {
  tagihan_item_id: string
  harga_baru:      number
}

export type PermintaanPotongan =
  | ({ aksi: 'periksa' } & SaringPotongan)
  | { aksi: 'terapkan'; pilihan: PilihanPotongan[] }

export interface HasilPotongan {
  /** Komponen yang dipotong */
  komponen: number
  /** Tagihan yang berubah */
  tagihan:  number
}

export interface UsulanPotongan<I> {
  item:     I
  /** tagihan_item.potongan yang baru */
  potongan: number
  terbayar: number
}

/**
 * Komponen satu tagihan yang harganya turun kalau potongan siswa hari ini diterapkan, dan
 * apakah tagihan itu utuh per komponen (kalau tidak, ia dibayar utuh dan tidak bisa dipotong).
 */
export function usulanPotongan<I extends ItemRincian & { komponen_id: string | null }>(
  totalNominal: number,
  items:        I[],
  pembayaran:   { jumlah: number; alokasi: unknown }[],
  beasiswa:     PotonganBeasiswa[],
): { utuh: boolean; usulan: UsulanPotongan<I>[] } {
  const rincian  = rincianKomponen(totalNominal, items, pembayaran)
  const terbayar = new Map(rincian.komponen.map(k => [k.item.id, k.terbayar]))
  const { perKomponen } = potonganPerKomponen(items, beasiswa)
  return {
    utuh: rincian.perKomponen,
    usulan: items.flatMap((item, i) => {
      const dibayar  = terbayar.get(item.id) ?? 0
      const potongan = Math.min(perKomponen[i], item.nominal - dibayar)
      return Number.isFinite(potongan) && potongan > item.potongan ? [{ item, potongan, terbayar: dibayar }] : []
    }),
  }
}
