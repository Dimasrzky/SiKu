import { bacaAlokasi, type ItemRincian } from './rincianKomponen'

// Komponen yang dibayar lewat SATU pembayaran — isi tombol mata di riwayat halaman
// Pembayaran (masukan bendahara, keputusan user 29 Nov 2026).
//
// - "Semua komponen" hanya kalau satu pembayaran itu sendiri menutup penuh seluruh komponen
//   tagihannya. Tagihan yang dilunasi bertahap menampilkan komponen tiap pembayarannya.
// - Komponen Rp 0 (beasiswa penuh) tidak pernah dibayar, jadi tidak ikut dihitung — kalau
//   ikut, siswanya tidak akan pernah berlabel "Semua komponen".
// - Pembayaran tanpa rincian (data lama, payment gateway, tagihan yang dibayar utuh) tidak
//   ditebak komponennya: melunasi seluruh tagihan berarti semua komponen, selain itu
//   memang belum tercatat per komponen.

export interface KomponenDibayar<I extends ItemRincian> {
  /** null kalau komponennya sudah tidak ada di rincian tagihan */
  item:   I | null
  nama:   string
  jumlah: number
  /** Harga komponen sesudah potongan; hanya terisi kalau pembayaran ini membayar sebagiannya */
  dari:   number | null
}

export type RincianPembayaran<I extends ItemRincian> =
  | { jenis: 'semua';    komponen: I[] }
  | { jenis: 'komponen'; komponen: KomponenDibayar<I>[] }
  | { jenis: 'tanpa_rincian' }

const hargaBersih = (i: ItemRincian): number => i.nominal - i.potongan

/** `items` = seluruh rincian tagihan yang dibayar `pembayaran` */
export function rincianPembayaran<I extends ItemRincian>(
  pembayaran:   { jumlah: number; alokasi: unknown },
  totalNominal: number,
  items:        I[],
): RincianPembayaran<I> {
  const berharga = items.filter(i => hargaBersih(i) > 0)
  // Pembayaran ini sendiri senilai seluruh tagihannya
  const melunasi = totalNominal > 0 && pembayaran.jumlah >= totalNominal

  const alokasi = bacaAlokasi(pembayaran.alokasi)
  if (!alokasi || alokasi.reduce((s, a) => s + a.jumlah, 0) !== pembayaran.jumlah) {
    return melunasi ? { jenis: 'semua', komponen: berharga } : { jenis: 'tanpa_rincian' }
  }

  // Nominal komponen bisa berubah sesudah dibayar (paket diedit), jadi tiap komponen ikut
  // diperiksa: pembayaran senilai total tagihan belum tentu menutup semuanya
  const dibayar = new Map<string, number>()
  for (const a of alokasi) dibayar.set(a.tagihan_item_id, (dibayar.get(a.tagihan_item_id) ?? 0) + a.jumlah)
  if (melunasi && berharga.length > 0 && berharga.every(i => (dibayar.get(i.id) ?? 0) >= hargaBersih(i))) {
    return { jenis: 'semua', komponen: berharga }
  }

  const perId = new Map(items.map(i => [i.id, i]))
  return {
    jenis: 'komponen',
    komponen: alokasi.map(a => {
      const item = perId.get(a.tagihan_item_id) ?? null
      return {
        item,
        // Nama dari rincian tagihan: komponen yang diganti namanya ikut diperbarui di sana,
        // salinan di alokasi tidak (sama dengan lib/kasKomponen)
        nama:   item?.nama_komponen || a.nama_komponen || 'Komponen',
        jumlah: a.jumlah,
        dari:   item && a.jumlah < hargaBersih(item) ? hargaBersih(item) : null,
      }
    }),
  }
}
