'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, MessageCircle, ReceiptText, RotateCw, X } from 'lucide-react'
import { ModalKopBelumLengkap } from '@/components/laporan/ModalKopBelumLengkap'
import { useKopLaporan } from '@/lib/useKopLaporan'
import { buildWaMeLink } from '@/lib/templates/waTagihan'
import { pesanWaKwitansi, tanggalKwitansi, waktuKwitansi, type DataKwitansi, type TandaKwitansi } from '@/lib/kwitansi'
import { terbitkanKwitansi, type KwitansiTersimpan } from '@/lib/kwitansiDb'

// Kwitansi pembayaran manual (permintaan user 4 Des 2026), dua keadaan:
// - 'baru': sesudah Catat Pembayaran Manual di Tagihan Aktif tersimpan. Kwitansinya
//   disimpan dulu ke database (nomor tetap); unduh dan WhatsApp baru aktif sesudahnya.
// - 'arsip': dibuka dari halaman Pembayaran (ikon kwitansi / cari nomor) untuk dicetak
//   ulang — isinya persis saat terbit, dengan tanda kalau pembayarannya sudah diubah.
// wa.me hanya mengisi pesan pengantar; PDF-nya dilampirkan sendiri oleh bendahara.

const formatRp = (n: number) => 'Rp ' + n.toLocaleString('id-ID')

type Props = {
  sekolahId:   string
  namaSekolah: string
  onTutup:     () => void
} & (
  | { jenis: 'baru'; data: DataKwitansi; noWa: string | null; siswaId: string; pembayaranIds: string[] }
  | { jenis: 'arsip'; kwitansi: KwitansiTersimpan }
)

interface Tersimpan { data: DataKwitansi; diterbitkan: string; tanda: TandaKwitansi; asli: DataKwitansi }

const PESAN_TANDA: Record<'diubah' | 'dibatalkan', string> = {
  diubah:     'Pembayaran di kwitansi ini sudah diubah sesudah kwitansi terbit. Nomornya tetap, isinya mengikuti data pembayaran terbaru, dan PDF-nya diberi cap DIUBAH.',
  dibatalkan: 'Semua pembayaran di kwitansi ini sudah dihapus. Kwitansi tidak berlaku lagi; PDF-nya diberi cap DIBATALKAN.',
}

export const ModalKwitansi = (props: Props) => {
  const { sekolahId, namaSekolah, onTutup } = props
  const { siapkanKop, pesanKop, tutupPesanKop } = useKopLaporan(sekolahId)

  const [tersimpan, setTersimpan] = useState<Tersimpan | null>(() => props.jenis === 'arsip'
    ? { data: props.kwitansi.data, diterbitkan: props.kwitansi.diterbitkan, tanda: props.kwitansi.tanda, asli: props.kwitansi.asli }
    : null)
  const [menyimpan,  setMenyimpan]  = useState(props.jenis === 'baru')
  const [galatSimpan, setGalatSimpan] = useState('')
  const [mengunduh, setMengunduh] = useState(false)
  const [terunduh,  setTerunduh]  = useState(false)
  const [galat,     setGalat]     = useState('')

  // Kwitansi baru disimpan sekali saja — termasuk saat React menjalankan efek dua kali
  const sudahMulai = useRef(false)
  const simpan = async () => {
    if (props.jenis !== 'baru') return
    setMenyimpan(true)
    setGalatSimpan('')
    const r = await terbitkanKwitansi({ sekolahId, siswaId: props.siswaId, pembayaranIds: props.pembayaranIds, data: props.data })
    setMenyimpan(false)
    if (r.error !== null) { setGalatSimpan(r.error); return }
    setTersimpan({ data: r.data.data, diterbitkan: r.data.diterbitkan, tanda: null, asli: r.data.data })
  }
  useEffect(() => {
    if (sudahMulai.current) return
    sudahMulai.current = true
    void simpan()
    // Hanya saat kotak dibuka
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const data     = tersimpan?.data ?? (props.jenis === 'baru' ? props.data : props.kwitansi.data)
  const noWa     = props.jenis === 'baru' ? props.noWa : props.kwitansi.noWa
  const nomorWa  = (noWa ?? '').replace(/\D/g, '')
  const tanda    = tersimpan?.tanda ?? null
  const tautanWa = tersimpan && nomorWa && tanda !== 'dibatalkan'
    ? buildWaMeLink(nomorWa, pesanWaKwitansi(tersimpan.data, namaSekolah))
    : null

  const unduh = async () => {
    if (!tersimpan) return
    setGalat('')
    setMengunduh(true)
    try {
      const kop = await siapkanKop('kwitansi')
      if (!kop) return
      const { unduhKwitansiPdf } = await import('@/lib/kwitansiPdf')
      unduhKwitansiPdf(kop, tersimpan.data, {
        diterbitkan: tersimpan.diterbitkan, tanda: tersimpan.tanda, cetakUlang: props.jenis === 'arsip',
        semula: tersimpan.tanda === 'diubah' ? { total: tersimpan.asli.total, tanggalBayar: tersimpan.asli.tanggalBayar } : null,
      })
      setTerunduh(true)
    } catch (e) {
      console.error('[Kwitansi] gagal membuat PDF:', e)
      setGalat('Kwitansi gagal dibuat. Coba lagi.')
    } finally {
      setMengunduh(false)
    }
  }

  const siap = !!tersimpan
  const keteranganWa = !siap
    ? 'Tersedia sesudah kwitansi tersimpan.'
    : tanda === 'dibatalkan'
      ? 'Kwitansi yang dibatalkan tidak dikirim ke orang tua.'
      : !nomorWa
        ? 'Nomor WhatsApp orang tua siswa ini belum diisi. Kwitansi tetap bisa diunduh.'
        : 'WhatsApp hanya terisi pesan pengantar. Unduh kwitansinya dulu, lalu lampirkan PDF-nya di chat yang terbuka.'

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
        <div role="dialog" aria-modal="true" aria-labelledby="judul-kwitansi"
          style={{ position: 'relative', background: '#fff', borderRadius: 16, width: '100%', maxWidth: 460, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 24px 60px rgba(0,0,0,0.22)', padding: '1.75rem 1.5rem 1.5rem' }}>
          <button onClick={onTutup} aria-label="Tutup"
            style={{ position: 'absolute', top: '1rem', right: '1rem', background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: 4, display: 'flex' }}>
            <X size={17} />
          </button>

          <div style={{ textAlign: 'center', marginBottom: '1.1rem' }}>
            <div style={{ width: 52, height: 52, borderRadius: '50%', background: props.jenis === 'baru' ? '#DCFCE7' : '#E0E7FF', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 0.75rem' }}>
              {props.jenis === 'baru' ? <CheckCircle2 size={26} color="#16A34A" /> : <ReceiptText size={24} color="#1A2C4E" />}
            </div>
            <div id="judul-kwitansi" style={{ fontWeight: 800, fontSize: '1.05rem', color: '#0F172A' }}>
              {props.jenis === 'baru' ? 'Pembayaran Tersimpan' : 'Kwitansi Pembayaran'}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#64748B', marginTop: 4 }}>
              {data.namaSiswa}{data.kelas ? ` · ${data.kelas}` : ''}
            </div>
          </div>

          {tanda && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: '#FEF2F2', border: '1.5px solid #FECACA', color: '#B91C1C', borderRadius: 10, padding: '0.65rem 0.85rem', fontSize: '0.78rem', lineHeight: 1.5, marginBottom: '0.9rem' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                {PESAN_TANDA[tanda]}
                {tanda === 'diubah' && tersimpan && (
                  <> Saat terbit: <strong>{formatRp(tersimpan.asli.total)}</strong>, dibayar {tanggalKwitansi(tersimpan.asli.tanggalBayar)}.</>
                )}
              </span>
            </div>
          )}

          <div style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, padding: '0.8rem 1rem', marginBottom: '1.1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.75rem', color: '#64748B', marginBottom: '0.5rem' }}>
              <span style={{ fontWeight: 700, color: siap ? '#1A2C4E' : '#94A3B8' }}>
                {siap ? `No. ${data.nomor}` : menyimpan ? 'Menyimpan kwitansi…' : 'Kwitansi belum tersimpan'}
              </span>
              <span>{tanggalKwitansi(data.tanggalBayar)}</span>
            </div>
            {data.rincian.map((r, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.8rem', color: '#475569', padding: '2px 0' }}>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.label}</span>
                <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatRp(r.jumlah)}{r.sisa > 0 ? '' : ' · lunas'}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #E2E8F0', marginTop: '0.5rem', paddingTop: '0.5rem', fontSize: '0.95rem', fontWeight: 800, color: '#1A2C4E' }}>
              <span>Total dibayar</span><span>{formatRp(data.total)}</span>
            </div>
            {tersimpan && (
              <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: '0.45rem' }}>
                Diterbitkan {waktuKwitansi(tersimpan.diterbitkan)} WIB{data.penerima ? ` oleh ${data.penerima}` : ''}
              </div>
            )}
          </div>

          {galatSimpan && (
            <div style={{ background: '#FEE2E2', color: '#B91C1C', borderRadius: 8, padding: '0.65rem 0.8rem', fontSize: '0.78rem', lineHeight: 1.5, marginBottom: '0.75rem' }}>
              <div style={{ fontWeight: 700, marginBottom: 2 }}>Pembayaran sudah tersimpan, tetapi kwitansinya belum.</div>
              {galatSimpan} Kalau kotak ini ditutup sekarang, kwitansi untuk pembayaran ini tidak bisa diterbitkan lagi.
              <button onClick={() => { void simpan() }} disabled={menyimpan}
                style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, padding: '0.45rem 0.8rem', background: '#B91C1C', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: '0.78rem', cursor: menyimpan ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                <RotateCw size={13} /> {menyimpan ? 'Menyimpan…' : 'Simpan kwitansi lagi'}
              </button>
            </div>
          )}

          {galat && (
            <div style={{ background: '#FEE2E2', color: '#DC2626', borderRadius: 8, padding: '0.6rem 0.8rem', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.75rem' }}>
              {galat}
            </div>
          )}

          <button onClick={unduh} disabled={!siap || mengunduh}
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '0.75rem', background: '#1A2C4E', color: '#fff', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: '0.88rem', cursor: !siap ? 'not-allowed' : mengunduh ? 'wait' : 'pointer', opacity: !siap || mengunduh ? 0.6 : 1, fontFamily: 'inherit', marginBottom: '0.6rem' }}>
            <Download size={16} /> {mengunduh ? 'Menyiapkan kwitansi…' : terunduh ? 'Unduh Kwitansi Lagi (PDF)' : 'Unduh Kwitansi (PDF)'}
          </button>

          {tautanWa ? (
            <a href={tautanWa} target="_blank" rel="noopener noreferrer"
              style={{ width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '0.7rem', background: '#fff', color: '#15803D', border: '1.5px solid #86EFAC', borderRadius: 10, fontWeight: 700, fontSize: '0.88rem', textDecoration: 'none' }}>
              <MessageCircle size={16} /> Kirim ke WhatsApp Orang Tua
            </a>
          ) : (
            <button disabled
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '0.7rem', background: '#F1F5F9', color: '#94A3B8', border: '1.5px solid #E2E8F0', borderRadius: 10, fontWeight: 700, fontSize: '0.88rem', cursor: 'not-allowed', fontFamily: 'inherit' }}>
              <MessageCircle size={16} /> Kirim ke WhatsApp Orang Tua
            </button>
          )}
          <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '0.4rem', lineHeight: 1.5 }}>ⓘ {keteranganWa}</div>

          <button onClick={onTutup}
            style={{ width: '100%', marginTop: '1rem', padding: '0.65rem', background: '#fff', color: '#64748B', border: '1.5px solid #E2E8F0', borderRadius: 10, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit' }}>
            Tutup
          </button>
        </div>
      </div>
      {pesanKop && <ModalKopBelumLengkap pesan={pesanKop} onTutup={tutupPesanKop} lapis={10000} />}
    </>
  )
}
