import type { BarisKwitansi, DataKwitansi } from './kwitansi'
import { bacaAlokasi, labelUnit, rincianKomponen, tanggalWIB, type ItemRincian } from './rincianKomponen'
import { periodeIndex } from './komponenTagihan'

// Isi kwitansi yang pembayarannya sudah diubah lewat Edit Pembayaran (koreksi user 4 Des
// 2026): disusun ulang dari data pembayaran terbaru, dengan aturan yang sama seperti saat
// terbit. Tanpa akses database — pemanggilnya lib/kwitansiDb.

export type BayarKwitansi   = { id: string; tagihan_id: string; jumlah: number; alokasi: unknown; tanggal_bayar: string; metode?: string | null }
export type TagihanKwitansi = { id: string; bulan: number; tahun: number; total_nominal: number; tagihan_item: ItemRincian[] | null }

const waktu = (p: BayarKwitansi) => new Date(p.tanggal_bayar).getTime()

/**
 * - satu baris per komponen (atau per tagihan yang dibayar utuh), bulan terlama dulu;
 * - sisa = sisa komponen itu sesudah pembayaran ini: pembayaran lain di tagihan itu yang
 *   lebih awal (urutan "Pembayaran ke-": tanggal bayar, lalu id) ikut dihitung, yang
 *   sesudahnya tidak;
 * - identitas siswa, keterangan, dan penanda tangan tetap dari salinan saat terbit;
 * - tanggal bayar ikut perubahan; kalau barisnya berbeda-beda, yang paling akhir;
 * - metode ikut perubahan (Edit Pembayaran bisa mengubahnya sejak 7 Des 2026) kalau semua
 *   barisnya sama; kalau berbeda-beda atau tidak termuat, tetap dari salinan.
 * null kalau tagihan salah satu pembayarannya tidak ikut termuat.
 */
export function isiKwitansiTerkini(
  asli: DataKwitansi, baris: BayarKwitansi[], tagihanDaftar: TagihanKwitansi[], semuaBayar: BayarKwitansi[],
): DataKwitansi | null {
  const tagihan = new Map(tagihanDaftar.map(t => [t.id, t]))
  if (baris.length === 0 || baris.some(p => !tagihan.has(p.tagihan_id))) return null

  const urut = [...baris].sort((a, b) => {
    const ta = tagihan.get(a.tagihan_id)!, tb = tagihan.get(b.tagihan_id)!
    return periodeIndex(ta.bulan, ta.tahun) - periodeIndex(tb.bulan, tb.tahun) || waktu(a) - waktu(b) || a.id.localeCompare(b.id)
  })
  const rincian: BarisKwitansi[] = []
  for (const p of urut) {
    const t = tagihan.get(p.tagihan_id)!
    const sampaiIni = semuaBayar.filter(x => x.tagihan_id === t.id && (waktu(x) < waktu(p) || (waktu(x) === waktu(p) && x.id <= p.id)))
    const alokasi = bacaAlokasi(p.alokasi)
    if (alokasi) {
      const r = rincianKomponen(t.total_nominal, t.tagihan_item ?? [], sampaiIni)
      for (const a of alokasi) {
        const k = r.komponen.find(c => c.item.id === a.tagihan_item_id)
        rincian.push({
          label:  labelUnit({ nama_komponen: k?.item.nama_komponen ?? a.nama_komponen, bulan: t.bulan, tahun: t.tahun }),
          jumlah: a.jumlah,
          sisa:   k?.sisa ?? 0,
        })
      }
    } else {
      const dibayar = sampaiIni.reduce((s, x) => s + x.jumlah, 0)
      rincian.push({
        label:  labelUnit({ nama_komponen: null, bulan: t.bulan, tahun: t.tahun }),
        jumlah: p.jumlah,
        sisa:   Math.max(0, t.total_nominal - dibayar),
      })
    }
  }
  const tanggalBayar = urut.map(p => tanggalWIB(new Date(p.tanggal_bayar))).sort().at(-1) ?? asli.tanggalBayar
  const metodeBaris  = new Set(baris.map(p => p.metode ?? null))
  const [metodeSama] = metodeBaris
  const metode       = metodeBaris.size === 1 && metodeSama ? metodeSama : asli.metode
  return { ...asli, rincian, total: baris.reduce((s, p) => s + p.jumlah, 0), tanggalBayar, metode }
}
