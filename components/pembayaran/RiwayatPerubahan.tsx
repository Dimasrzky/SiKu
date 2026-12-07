'use client'

import { supabase } from '@/lib/supabase'
import { labelIsiLog, SELECT_LOG, type IsiLog, type LogPembayaran } from '@/lib/editPembayaran'
import { formatRupiah } from '@/lib/formatLaporan'
import { labelMetodeBayar } from '@/lib/metodeBayar'

// "Riwayat perubahan" di modal detail pembayaran: isi sebelum dan sesudah setiap edit,
// siapa yang mengubah, dan alasannya. Pembayaran yang dihapus tidak punya baris di halaman
// Pembayaran, jadi catatannya hanya ada di database.

/**
 * Perubahan pada pembayaran-pembayaran itu (satu baris tabel bisa memuat beberapa), terbaru
 * dulu. Riwayat hanya pelengkap: kalau gagal dimuat, detail lainnya tetap tampil.
 */
export async function muatRiwayatPerubahan(pembayaranIds: string[]): Promise<LogPembayaran[]> {
  if (pembayaranIds.length === 0) return []
  const { data, error } = await supabase
    .from('pembayaran_log')
    .select(SELECT_LOG)
    .overlaps('pembayaran_ids', pembayaranIds)
    .order('created_at', { ascending: false })
    .limit(20)
  return error ? [] : (data ?? []) as unknown as LogPembayaran[]
}

const tanggal = (iso: string): string =>
  new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })

const waktu = (iso: string): string => new Date(iso).toLocaleString('id-ID', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
})

const ringkas = (isi: IsiLog): string =>
  `${formatRupiah(isi.jumlah)} untuk ${labelIsiLog(isi)}, dibayar ${tanggal(isi.tanggal_bayar)}${isi.metode ? ` · ${labelMetodeBayar(isi.metode)}` : ''}`

const Isi = ({ label, baris }: { label: string; baris: IsiLog[] }) => (
  <div style={{ display: 'flex', gap: 8, fontSize: '0.76rem', color: '#475569', lineHeight: 1.5, marginTop: 4 }}>
    <span style={{ flex: '0 0 58px', color: 'var(--text-muted)' }}>{label}</span>
    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
      {baris.map((b, i) => <span key={i} style={{ display: 'block' }}>{ringkas(b)}</span>)}
    </span>
  </div>
)

export const RiwayatPerubahan = ({ log }: { log: LogPembayaran[] }) => (
  <section aria-label="Riwayat perubahan" style={{ marginTop: '1.1rem' }}>
    <div style={{ fontSize: '0.875rem', fontWeight: 700, color: '#1A2C4E', marginBottom: '0.5rem' }}>Riwayat perubahan</div>
    <div style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, overflow: 'hidden' }}>
      {log.map((l, i) => (
        <div key={l.id} style={{ padding: '0.7rem 1rem', borderTop: i > 0 ? '1px solid #F1F5F9' : 'none' }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#374151', overflowWrap: 'anywhere' }}>{l.alasan}</div>
          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 1 }}>{l.nama_pengubah}, {waktu(l.created_at)} WIB</div>
          <Isi label="Sebelum" baris={[l.sebelum]} />
          <Isi label="Sesudah" baris={l.sesudah} />
        </div>
      ))}
    </div>
  </section>
)
