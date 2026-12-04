'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, Clock, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { BULAN_PANJANG, formatRupiah } from '@/lib/formatLaporan'
import { rincianPembayaran } from '@/lib/komponenDibayar'
import type { LogPembayaran } from '@/lib/editPembayaran'
import type { ItemRincian, UnitBayar } from '@/lib/rincianKomponen'
import { BlokTeks, giliran } from '@/components/skeleton/Blok'
import { muatRiwayatPerubahan, RiwayatPerubahan } from './RiwayatPerubahan'

// Isi tombol mata di riwayat halaman Pembayaran (masukan bendahara, 29 Nov 2026): satu
// baris riwayat dibayar untuk komponen apa saja. Aturannya di lib/komponenDibayar.
// Bukti transfer yang menunggu verifikasi belum menjadi pembayaran, jadi yang tampil
// adalah komponen pilihan orang tua, ditandai belum tercatat.

/** Satu pembayaran (satu tagihan) di baris itu */
export interface BagianDetail {
  pembayaranId: string
  tagihanId:    string
  /** "November 2026" */
  bulanTagihan: string
  nominal:      number
  tagihanTotal: number
  alokasi:      unknown
}

export interface DetailPembayaran {
  siswa:        { nama: string; nis: string | null; kelas: string; warna: string; inisial: string }
  /** Bulan tagihan yang dibayar, mis. "November, Desember 2026" */
  bulanTagihan: string | null
  /** "Pembayaran ke-1", "Nov ke-2 · Des ke-1"; null untuk bukti yang belum tercatat */
  urutan:       string | null
  tanggal:      string | null
  metode:       string | null
  /** Jumlah semua bagiannya */
  nominal:      number
  /**
   * Pembayaran satu siswa pada hari dan metode yang sama tampil sebagai satu baris
   * (lib/gabungPembayaran), bulan tagihan terlama dulu. Kosong untuk bukti yang menunggu.
   */
  bagian:       BagianDetail[]
  /** Terisi untuk bukti transfer yang belum diverifikasi; `pilihan` null kalau buktinya tanpa pilihan */
  menunggu:     { pilihan: UnitBayar[] | null; totalDipilih: number } | null
}

interface ItemDetail extends ItemRincian {
  warna: string
}

const WARNA_BAWAAN = '#94A3B8'

const Baris = ({ ikon, nama, catatan, nilai, akhir = false, hijau = false }: {
  ikon: ReactNode; nama: string; catatan?: string | null; nilai: string; akhir?: boolean; hijau?: boolean
}) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0.65rem 1rem', borderBottom: akhir ? 'none' : '1px solid #F1F5F9', background: hijau ? '#F0FDF4' : undefined }}>
    {ikon}
    <span style={{ flex: 1, minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: hijau ? 800 : 600, color: hijau ? '#15803D' : '#374151', overflowWrap: 'anywhere' }}>{nama}</span>
      {catatan && <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 1 }}>{catatan}</span>}
    </span>
    <span style={{ fontSize: '0.85rem', fontWeight: 700, color: hijau ? '#15803D' : '#1A2C4E', whiteSpace: 'nowrap', flexShrink: 0 }}>{nilai}</span>
  </div>
)

const Titik = ({ warna }: { warna: string }) => (
  <span style={{ width: 8, height: 8, borderRadius: '50%', background: warna, flexShrink: 0 }} />
)

const Pesan = ({ children, galat = false }: { children: ReactNode; galat?: boolean }) => (
  <div style={{ padding: '0.9rem 1rem', fontSize: '0.8rem', lineHeight: 1.5, color: galat ? '#DC2626' : '#64748B' }}>{children}</div>
)

const JumlahBaris = ({ label, nilai, utama = false }: { label: string; nilai: number; utama?: boolean }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem', fontSize: utama ? '0.95rem' : '0.82rem', fontWeight: utama ? 800 : 600, color: utama ? '#1A2C4E' : '#64748B' }}>
    <span>{label}</span>
    <span style={{ whiteSpace: 'nowrap' }}>{formatRupiah(nilai)}</span>
  </div>
)

export const ModalDetailPembayaran = ({ detail, onTutup }: {
  detail:  DetailPembayaran
  onTutup: () => void
}) => {
  const { siswa, bulanTagihan, menunggu, nominal, bagian } = detail
  const tercatat = menunggu === null

  // Id-nya disatukan jadi teks supaya efek di bawah tidak berjalan ulang setiap render
  const kunciBayar   = bagian.map(b => b.pembayaranId).join(',')
  const kunciTagihan = [...new Set(bagian.map(b => b.tagihanId))].join(',')

  // Rincian tiap tagihannya, untuk tahu apakah pembayarannya menutup semua komponennya
  const [items, setItems] = useState<Map<string, ItemDetail[]> | null>(null)
  const [gagal, setGagal] = useState(false)
  const [log,   setLog]   = useState<LogPembayaran[]>([])

  useEffect(() => {
    if (!kunciBayar) return
    let batal = false
    const muat = async () => {
      const hasil = await muatRiwayatPerubahan(kunciBayar.split(','))
      if (!batal) setLog(hasil)
    }
    muat()
    return () => { batal = true }
  }, [kunciBayar])

  useEffect(() => {
    if (!tercatat || !kunciTagihan) return
    let batal = false
    const muat = async () => {
      const { data, error } = await supabase
        .from('tagihan_item')
        .select('id, tagihan_id, nama_komponen, nominal, potongan, komponen:komponen_id(kelas_warna)')
        .in('tagihan_id', kunciTagihan.split(','))
        .limit(1000)
      if (batal) return
      if (error) { setGagal(true); return }
      type ItemRaw = Omit<ItemRincian, 'potongan'> & { tagihan_id: string; potongan: number | null; komponen: { kelas_warna: string | null } | null }
      const per = new Map<string, ItemDetail[]>()
      for (const i of (data ?? []) as unknown as ItemRaw[]) {
        per.set(i.tagihan_id, [...(per.get(i.tagihan_id) ?? []), {
          id: i.id, nama_komponen: i.nama_komponen, nominal: Number(i.nominal), potongan: Number(i.potongan ?? 0),
          warna: i.komponen?.kelas_warna ?? WARNA_BAWAAN,
        }])
      }
      setItems(per)
    }
    muat()
    return () => { batal = true }
  }, [kunciTagihan, tercatat])

  useEffect(() => {
    const tekan = (e: KeyboardEvent) => { if (e.key === 'Escape') onTutup() }
    document.addEventListener('keydown', tekan)
    return () => document.removeEventListener('keydown', tekan)
  }, [onTutup])

  const isiTercatat = (): ReactNode => {
    if (gagal) return <Pesan galat>Rincian komponen gagal dimuat. Tutup lalu buka lagi untuk mencoba ulang.</Pesan>
    if (!items) {
      return (
        <div aria-busy="true">
          <span role="status" className="skeleton-sr">Memuat rincian komponen…</span>
          {[0, 1].map(i => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0.65rem 1rem', borderBottom: i === 0 ? '1px solid #F1F5F9' : 'none' }}>
              <BlokTeks lebar={giliran([130, 100], i)} ukuran="0.85rem" style={{ flex: 1 }} />
              <BlokTeks lebar={84} ukuran="0.85rem" />
            </div>
          ))}
        </div>
      )
    }

    // Beberapa bulan tagihan: tiap bulan diberi judul sendiri
    const banyak = bagian.length > 1
    return bagian.map((b, bi) => {
      const akhirBagian = bi === bagian.length - 1
      return (
        <div key={b.pembayaranId}>
          {banyak && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', padding: '0.5rem 1rem', background: '#F8FAFC', borderBottom: '1px solid #F1F5F9', borderTop: bi > 0 ? '1px solid #E2E8F0' : 'none', fontSize: '0.75rem', fontWeight: 800, color: '#1A2C4E' }}>
              <span>Tagihan {b.bulanTagihan}</span>
              <span style={{ whiteSpace: 'nowrap' }}>{formatRupiah(b.nominal)}</span>
            </div>
          )}
          {isiBagian(b, items.get(b.tagihanId) ?? [], akhirBagian)}
        </div>
      )
    })
  }

  const isiBagian = (b: BagianDetail, itemsTagihan: ItemDetail[], akhirBagian: boolean): ReactNode => {
    const rincian = rincianPembayaran({ jumlah: b.nominal, alokasi: b.alokasi }, b.tagihanTotal, itemsTagihan)
    if (rincian.jenis === 'tanpa_rincian') return <Pesan>Pembayaran ini belum tercatat per komponen.</Pesan>
    if (rincian.jenis === 'semua') {
      const tagihan = `tagihan ${b.bulanTagihan}`
      const catatan = rincian.komponen.length > 1 ? `${rincian.komponen.length} komponen ${tagihan}`
        : rincian.komponen.length === 1 ? `${rincian.komponen[0].nama_komponen}, ${tagihan}`
        : `Melunasi ${tagihan}`
      return (
        <Baris hijau akhir={akhirBagian} ikon={<CheckCircle2 size={17} color="#15803D" style={{ flexShrink: 0 }} />}
          nama="Semua komponen" catatan={catatan} nilai={formatRupiah(b.nominal)} />
      )
    }
    return rincian.komponen.map((k, i) => (
      <Baris key={i} akhir={akhirBagian && i === rincian.komponen.length - 1} ikon={<Titik warna={k.item?.warna ?? WARNA_BAWAAN} />}
        nama={k.nama} catatan={k.dari !== null ? `dari ${formatRupiah(k.dari)}` : null} nilai={formatRupiah(k.jumlah)} />
    ))
  }

  const isiMenunggu = (pilihan: UnitBayar[] | null): ReactNode => pilihan
    ? pilihan.map((u, i) => (
        <Baris key={i} akhir={i === pilihan.length - 1} ikon={<Titik warna="#D97706" />}
          nama={u.nama_komponen ?? 'Seluruh tagihan'} catatan={`${BULAN_PANJANG[u.bulan] ?? ''} ${u.tahun}`.trim()} nilai={formatRupiah(u.sisa)} />
      ))
    : <Pesan>Bukti ini dikirim tanpa pilihan komponen.</Pesan>

  const dicicil = menunggu !== null && menunggu.totalDipilih > nominal
  const info = [
    { label: 'Tagihan',                             nilai: bulanTagihan ?? '—' },
    ...(detail.urutan !== null ? [{ label: 'Urutan', nilai: detail.urutan }] : []),
    { label: tercatat ? 'Tanggal bayar' : 'Dikirim', nilai: detail.tanggal
      ? new Date(detail.tanggal).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '—' },
    { label: 'Metode',                              nilai: detail.metode ?? '—' },
  ]

  return (
    <div onClick={onTutup}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(18,47,102,0.45)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div role="dialog" aria-modal="true" aria-labelledby="judul-detail-pembayaran" className="pg-muncul" onClick={e => e.stopPropagation()}
        style={{ position: 'relative', background: '#fff', borderRadius: 16, width: '100%', maxWidth: 440, maxHeight: '90vh', overflowY: 'auto', padding: '1.5rem', boxShadow: '0 24px 64px rgba(18,47,102,0.22)' }}>

        <button type="button" onClick={onTutup} aria-label="Tutup" autoFocus className="fp-tekan"
          style={{ position: 'absolute', top: '1.25rem', right: '1.25rem', background: '#F1F5F9', border: 'none', borderRadius: 8, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}>
          <X size={17} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.875rem', marginBottom: '1rem', paddingBottom: '1rem', borderBottom: '1px solid #F1F5F9', paddingRight: '2.5rem' }}>
          <div style={{ width: 44, height: 44, borderRadius: '50%', background: siswa.warna, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.88rem', color: '#fff', flexShrink: 0 }}>
            {siswa.inisial}
          </div>
          <div style={{ minWidth: 0 }}>
            <div id="judul-detail-pembayaran" style={{ fontWeight: 800, fontSize: '1rem', color: '#1A2C4E', overflowWrap: 'anywhere' }}>{siswa.nama}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{siswa.kelas}{siswa.nis ? ` • NIS ${siswa.nis}` : ''}</div>
          </div>
        </div>

        {!tercatat && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: '#FEF3C7', color: '#92400E', borderRadius: 10, padding: '0.65rem 0.9rem', marginBottom: '1rem', fontSize: '0.8rem', fontWeight: 600, lineHeight: 1.5 }}>
            <Clock size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Menunggu verifikasi. Belum tercatat sebagai pembayaran.</span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.1rem' }}>
          {info.map(b => (
            <div key={b.label} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.85rem' }}>
              <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>{b.label}</span>
              <span style={{ fontWeight: 700, color: '#1A2C4E', textAlign: 'right' }}>{b.nilai}</span>
            </div>
          ))}
        </div>

        <div style={{ fontSize: '0.875rem', fontWeight: 700, color: '#1A2C4E', marginBottom: '0.5rem' }}>
          {tercatat ? 'Komponen yang dibayar' : 'Komponen yang dipilih orang tua'}
        </div>
        <div style={{ border: '1.5px solid #E2E8F0', borderRadius: 10, overflow: 'hidden', maxHeight: 300, overflowY: 'auto' }}>
          {menunggu ? isiMenunggu(menunggu.pilihan) : isiTercatat()}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: '1rem', paddingTop: '0.875rem', borderTop: '1.5px solid #E2E8F0' }}>
          {dicicil && <JumlahBaris label="Total yang dipilih" nilai={menunggu.totalDipilih} />}
          <JumlahBaris utama label={tercatat ? 'Total dibayar' : dicicil ? 'Dikirim (cicilan)' : 'Total dikirim'} nilai={nominal} />
          {dicicil && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Cicilannya dibagi ke komponen di atas saat bukti disetujui.
            </div>
          )}
        </div>

        {log.length > 0 && <RiwayatPerubahan log={log} />}
      </div>
    </div>
  )
}
