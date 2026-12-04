import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { DataKop } from './kopLaporan'
import { ATAS_KOP, JARAK_ISI, lebarTeks, pasangKopSemuaHalaman, tataKop } from './kopPdf'
import { terbilangRupiah } from './terbilang'
import { labelMetode, namaBerkasKwitansi, tanggalKwitansi, waktuKwitansi, type DataKwitansi, type TandaKwitansi } from './kwitansi'

/** Keadaan kwitansi tersimpan, untuk kaki halaman dan cap */
export interface InfoKwitansi {
  /** Waktu terbit (kwitansi.created_at) */
  diterbitkan: string
  tanda:       TandaKwitansi
  /** Diunduh lagi sesudah kotak "Pembayaran Tersimpan" ditutup */
  cetakUlang:  boolean
  /** Isi saat terbit untuk kwitansi DIUBAH — disebut di kaki halaman sebagai pembanding */
  semula?:     { total: number; tanggalBayar: string } | null
}

const CAP: Record<'diubah' | 'dibatalkan', [string, string]> = {
  diubah:     ['DIUBAH', 'sesudah kwitansi terbit'],
  dibatalkan: ['DIBATALKAN', 'pembayaran sudah dihapus'],
}

// Kwitansi pembayaran yang dicatat manual di Tagihan Aktif (permintaan user 4 Des 2026):
// PDF A5 mendatar berkop sekolah (kop yang sama dengan Laporan — lebar A5 mendatar sama
// dengan A4 tegak, jadi kopnya identik), nomor dari tanggal bayar + kode acak (tidak
// disimpan di database), rincian per bulan/komponen, terbilang, dan tanda tangan
// bendahara saja. PDF untuk bendahara; ke orang tua dikirim manual lewat WhatsApp.
// Hanya untuk komponen 'use client' (diimpor dinamis).

const NAVY: [number, number, number] = [26, 44, 78]
const ABU:  [number, number, number] = [241, 245, 249]

const KIRI  = 10
const TEPI_BAWAH = 10

const formatRp = (n: number) => 'Rp ' + n.toLocaleString('id-ID')

// Font bawaan jsPDF (helvetica) tidak menjamin tanda pisah en/em dan tanda minus
const teksPdf = (s: string) => s.replace(/[–—−]/g, '-')

/**
 * Satu baris yang muat di lebarMax (font aktif): huruf diperkecil sampai 7 pt, lalu
 * dipotong dengan "..." — nama siswa/wali yang panjang tidak boleh menimpa kolom sebelahnya.
 */
function muatkan(doc: jsPDF, teks: string, ukuran: number, lebarMax: number): { teks: string; ukuran: number } {
  for (let u = ukuran; u >= 7; u -= 0.5) {
    if (lebarTeks(doc, teks, u) <= lebarMax) return { teks, ukuran: u }
  }
  let potong = teks
  while (potong.length > 1 && lebarTeks(doc, `${potong}...`, 7) > lebarMax) potong = potong.slice(0, -1)
  return { teks: `${potong.trimEnd()}...`, ukuran: 7 }
}

export function buatKwitansiPdf(kop: DataKop, k: DataKwitansi, info: InfoKwitansi): jsPDF {
  const doc    = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a5' })
  const lebar  = doc.internal.pageSize.getWidth()
  const tinggi = doc.internal.pageSize.getHeight()
  const kanan  = lebar - KIRI
  const tengah = lebar / 2
  const tata   = tataKop(doc, kop, { atas: ATAS_KOP, kiri: KIRI, kanan })
  const atasLanjutan = tata.bawah + JARAK_ISI
  // Kwitansi DIUBAH punya satu baris kaki tambahan (isi saat terbit)
  const tepiBawah = info.semula ? TEPI_BAWAH + 4 : TEPI_BAWAH

  // ── Judul ──
  let y = tata.bawah + 6
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...NAVY)
  doc.text('KWITANSI PEMBAYARAN', tengah, y, { align: 'center' })
  y += 4.2
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100)
  doc.text(`No. ${k.nomor}`, tengah, y, { align: 'center' })

  // Cap merah di kanan judul: pembayarannya sudah diubah/dihapus sesudah kwitansi terbit
  if (info.tanda) {
    const [besar, kecil] = CAP[info.tanda]
    const lebarCap = 44
    const xCap = kanan - lebarCap
    const yCap = y - 9.6
    doc.setDrawColor(220, 38, 38); doc.setLineWidth(0.6)
    doc.roundedRect(xCap, yCap, lebarCap, 11, 1.5, 1.5, 'S')
    doc.setTextColor(220, 38, 38)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11)
    doc.text(besar, xCap + lebarCap / 2, yCap + 5, { align: 'center' })
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7)
    doc.text(kecil, xCap + lebarCap / 2, yCap + 8.8, { align: 'center' })
    doc.setDrawColor(0); doc.setLineWidth(0.2)
  }

  // ── Identitas: dua kolom ──
  y += 5.8
  const BARIS = 4.4
  const LEBAR_LABEL = 25
  const kolom = [
    { x: KIRI, isi: [['Nama Siswa', k.namaSiswa], ['NIS', k.nis || '-'], ['Kelas', k.kelas || '-']] },
    { x: tengah + 6, isi: [['Diterima dari', k.namaWali ? `${k.namaWali} (Orang tua/wali)` : 'Orang tua/wali'], ['Tanggal Bayar', tanggalKwitansi(k.tanggalBayar)], ['Metode', labelMetode(k.metode)]] },
  ]
  for (const [ki, { x, isi }] of kolom.entries()) {
    const ujung = ki === 0 ? tengah - 2 : kanan
    isi.forEach(([label, nilai], i) => {
      const yb = y + i * BARIS
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100)
      doc.text(label, x, yb)
      doc.text(':', x + LEBAR_LABEL - 2, yb)
      doc.setFont('helvetica', 'bold'); doc.setTextColor(0)
      const isi = muatkan(doc, teksPdf(nilai), 9, ujung - (x + LEBAR_LABEL))
      doc.setFontSize(isi.ukuran)
      doc.text(isi.teks, x + LEBAR_LABEL, yb)
    })
  }
  y += 2 * BARIS + 3.5

  // ── Rincian ──
  autoTable(doc, {
    startY: y,
    margin: { left: KIRI, right: KIRI, top: atasLanjutan, bottom: tepiBawah },
    theme: 'grid',
    head: [['No', 'Pembayaran', 'Jumlah', 'Keterangan']],
    body: k.rincian.map((r, i) => [
      String(i + 1),
      teksPdf(r.label),
      formatRp(r.jumlah),
      r.sisa > 0 ? `Sebagian, sisa ${formatRp(r.sisa)}` : 'Lunas',
    ]),
    foot: [[{ content: 'Total Dibayar', colSpan: 2, styles: { halign: 'right' } }, formatRp(k.total), '']],
    showFoot: 'lastPage',
    styles:     { font: 'helvetica', fontSize: 8.5, cellPadding: 1.2, lineColor: [226, 232, 240], lineWidth: 0.2, textColor: [30, 41, 59] },
    headStyles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: ABU, textColor: NAVY, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      2: { cellWidth: 36, halign: 'right' },
      3: { cellWidth: 52 },
    },
  })
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 5

  // ── Terbilang + keterangan (kiri) dan tanda tangan bendahara (kanan) ──
  const xTtd     = KIRI + (kanan - KIRI) * 0.675
  const lebarKiri = xTtd - KIRI - 6
  doc.setFontSize(9)
  const terbilang = doc.splitTextToSize(teksPdf(terbilangRupiah(k.total)), lebarKiri) as string[]
  const catatan   = k.catatan?.trim() ? doc.splitTextToSize(teksPdf(k.catatan.trim()), lebarKiri) as string[] : []
  // Nama bendahara di baris ke-4: tiga baris kosong untuk tanda tangan
  const BARIS_TTD = 4.4
  const tinggiKiri = 4.2 * (1 + terbilang.length) + (catatan.length ? 2 + 4.2 * (1 + catatan.length) : 0)
  const tinggiTtd  = 4 * BARIS_TTD + 2
  if (y + Math.max(tinggiKiri, tinggiTtd) > tinggi - tepiBawah) {
    doc.addPage()
    y = atasLanjutan + 6
  }

  let yk = y
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100)
  doc.text('Terbilang:', KIRI, yk)
  doc.setFont('helvetica', 'bolditalic'); doc.setTextColor(0)
  terbilang.forEach(b => { yk += 4.2; doc.text(b, KIRI, yk) })
  if (catatan.length) {
    yk += 6.2
    doc.setFont('helvetica', 'normal'); doc.setTextColor(100)
    doc.text('Keterangan:', KIRI, yk)
    doc.setTextColor(0)
    catatan.forEach(b => { yk += 4.2; doc.text(b, KIRI, yk) })
  }

  const ttd = kop.tandaTangan
  const lebarTtd = kanan - xTtd
  const tulisTtd = (teks: string, i: number, tebal = false) => {
    doc.setFont('helvetica', tebal ? 'bold' : 'normal'); doc.setTextColor(0)
    const isi = muatkan(doc, teksPdf(teks), 10, lebarTtd)
    doc.setFontSize(isi.ukuran)
    doc.text(isi.teks, xTtd, y + i * BARIS_TTD)
  }
  tulisTtd(`${ttd.kota}, ${tanggalKwitansi(k.tanggalBayar)}`, 0)
  tulisTtd(`Bendahara ${ttd.lembaga}`, 1)
  // Penanda tangan = bendahara yang menerbitkan, juga saat dicetak ulang akun lain
  tulisTtd(k.penerima || ttd.bendahara, 4, true)

  // ── Kaki halaman + kop di setiap halaman ──
  const kaki = `Kwitansi ${k.nomor} · diterbitkan ${waktuKwitansi(info.diterbitkan)} WIB`
    + (info.cetakUlang ? ` · dicetak ulang ${waktuKwitansi(new Date().toISOString())} WIB` : '')
  const jumlah = doc.getNumberOfPages()
  for (let p = 1; p <= jumlah; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(140)
    doc.text(kaki, KIRI, tinggi - 5)
    if (info.semula) {
      doc.setTextColor(220, 38, 38)
      doc.text(`Isi diperbarui mengikuti pembayaran terbaru. Saat terbit: ${formatRp(info.semula.total)}, dibayar ${tanggalKwitansi(info.semula.tanggalBayar)}.`, KIRI, tinggi - 8.5)
      doc.setTextColor(140)
    }
    if (jumlah > 1) doc.text(`Halaman ${p} dari ${jumlah}`, kanan, tinggi - 5, { align: 'right' })
  }
  pasangKopSemuaHalaman(doc, tata)
  return doc
}

export function unduhKwitansiPdf(kop: DataKop, k: DataKwitansi, info: InfoKwitansi): void {
  buatKwitansiPdf(kop, k, info).save(namaBerkasKwitansi(k))
}
