// Tunggakan awal: tunggakan dari bulan-bulan sebelum sekolah memakai SiKu (mis. tahun
// ajaran mulai Juli, sekolah baru memakai SiKu di Oktober). Bendahara memasukkannya di
// Tagihan Aktif, dan tersimpan sebagai tagihan biasa untuk bulan itu bertanda
// tagihan.sumber = 'input_manual'. Status Menunggak tidak pernah ditulis: ia dihitung dari
// tagihan bulan lalu yang belum lunas, jadi halaman bayar wali, pesan WhatsApp, Catat
// Pembayaran Manual, Dashboard, dan Laporan ikut menagihnya tanpa aturan tambahan.
//
// Aturannya:
// - Bulan yang bisa diisi: tahun ajaran aktif, dari bulan mulainya sampai bulan lalu, dan
//   hanya bulan yang belum punya tagihan untuk siswa itu. Bulan yang sudah diterbitkan
//   SiKu tidak bisa diisi, jadi tidak ada tagihan ganda.
// - Nominal = yang masih terutang (sesudah beasiswa, dikurangi yang sudah dibayar di luar
//   SiKu). Disimpan apa adanya di tagihan_item.nominal dengan potongan 0.
// - Tunggakan awal bisa diubah atau dihapus selama belum ada pembayaran / bukti transfer.
//
// Tunggakan dari TAHUN AJARAN SEBELUMNYA (keputusan user 29 Nov 2026) memakai tagihan yang
// sama, dengan aturan yang berbeda di tiga hal:
// - Bulannya: sampai 6 tahun ajaran ke belakang, dihitung mundur per 12 bulan dari awal
//   tahun ajaran aktif. Tahun ajarannya tidak perlu ada di database — yang menentukan
//   tagihan hanya bulan dan tahunnya. JANGAN membuat baris tahun_ajaran lama untuk ini
//   (lihat lib/tahunAjaran).
// - Komponennya dipilih dari semua komponen sekolah dengan nominal awal kosong: kelas dan
//   harga siswa waktu itu tidak diketahui, jadi paket kelas sekarang tidak dipakai. Dengan
//   alasan yang sama kelas di tagihannya dikosongkan — laporan per jenjang dan kelas
//   melewatinya, angka sekolah tetap memuatnya.
// - Penyimpanannya eksplisit per bulan (`lama`): bulan yang tidak dikirim TIDAK disentuh.
//   Bagian tahun ajaran aktif (`bulan`) adalah keadaan yang diinginkan, dan hanya berlaku
//   untuk bulan-bulannya sendiri. Bagian yang tidak dikirim tidak disentuh sama sekali.
//
// Terbuka untuk semua sekolah sejak 30 Okt 2026 (sebelumnya khusus sekolah demo); route-nya di
// /api/tagihan/tunggakan-awal, tombolnya di halaman Tagihan Aktif.
//
// Berkas ini dipakai browser dan server — jangan mengimpor apa pun yang khusus server.

/** Nilai tagihan.sumber untuk tunggakan yang dimasukkan bendahara */
export const SUMBER_INPUT_MANUAL = 'input_manual'

/** Batas atas nominal satu komponen, penjaga salah ketik angka nol */
export const NOMINAL_MAKS = 100_000_000

/** Tahun ajaran sebelumnya yang bisa diisi — selama masa sekolah SD/MI */
export const MAKS_TAHUN_LAMA = 6

/**
 * - `kosong`: belum ada tagihan untuk bulan ini — bisa diisi
 * - `manual`: sudah berisi tunggakan awal — bisa diubah atau dihapus kecuali terkunci
 * - `sistem`: sudah diterbitkan SiKu — tidak bisa diisi di sini
 */
export type KeadaanBulan = 'kosong' | 'manual' | 'sistem'

export interface KomponenTunggakanAwal {
  komponen_id:  string
  nama:         string
  jenis:        string
  /** Warna komponen (komponen_tagihan.kelas_warna) untuk chip dan kolom nominal */
  warna:        string | null
  /** Yang masih terutang: tersimpan, atau usulan dari paket kelas sesudah beasiswa */
  nominal:      number
  /** Sudah tersimpan di tunggakan awal bulan ini */
  tersimpan:    boolean
  /**
   * Komponen per semester / sekali bayar: komponen dengan kunci yang sama hanya boleh
   * ditagih di satu bulan (satu semester / satu tahun ajaran). null untuk komponen rutin.
   */
  kunciCakupan: string | null
  /**
   * Hanya tahun ajaran sebelumnya: komponennya sudah dihapus dari sekolah, jadi baris ini
   * tidak bisa diubah dan selalu ikut selama bulannya tersimpan. `komponen_id`-nya bukan
   * id komponen dan tidak dikirim.
   */
  tetap?:       boolean
}

export interface BulanTunggakanAwal {
  bulan:       number
  tahun:       number
  keadaan:     KeadaanBulan
  tagihan_id:  string | null
  /** Alasan tunggakan awal ini tidak bisa diubah lagi; null kalau masih bisa */
  terkunci:    string | null
  komponen:    KomponenTunggakanAwal[]
}

/** Satu tahun ajaran sebelum yang aktif; `nama` dihitung dari bulannya, mis. "2025/2026" */
export interface TahunAjaranLama {
  nama:  string
  /** Terlama dulu; `komponen` = semua komponen sekolah, yang belum tersimpan bernominal 0 */
  bulan: BulanTunggakanAwal[]
}

export interface DataTunggakanAwal {
  siswa: {
    id:          string
    nama:        string
    nis:         string | null
    kelas_nama:  string | null
    kelas_warna: string | null
  }
  tahunAjaran: string
  /** Terlama dulu */
  bulan:       BulanTunggakanAwal[]
  /** Kelas siswa belum masuk paket tahun ajaran aktif, jadi tidak ada usulan komponen */
  tanpaPaket:  boolean
  /** Tahun ajaran sebelumnya, terbaru dulu */
  tahunLama:   TahunAjaranLama[]
}

export interface IsianBulanTunggakan {
  bulan:    number
  tahun:    number
  komponen: { komponen_id: string; nominal: number }[]
}

/** Perubahan satu bulan di tahun ajaran sebelumnya; `hapus` mengabaikan komponennya */
export interface IsianBulanLama extends IsianBulanTunggakan {
  aksi: 'simpan' | 'hapus'
}

/** Minimal salah satu bagian terisi. Bagian yang tidak dikirim tidak disentuh sama sekali. */
export interface SimpanTunggakanAwal {
  siswa_id: string
  /**
   * Tahun ajaran AKTIF, isi yang diinginkan: bulannya yang berisi tunggakan awal tapi tidak
   * dikirim dihapus; bulan yang terkunci tidak disentuh.
   */
  bulan?: IsianBulanTunggakan[]
  /** Tahun ajaran SEBELUMNYA, hanya bulan yang berubah: yang tidak dikirim tidak disentuh */
  lama?:  IsianBulanLama[]
}

export interface HasilSimpanTunggakanAwal {
  dibuat:  number
  diubah:  number
  dihapus: number
}

export const BULAN_TUNGGAKAN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export const labelBulan = (b: { bulan: number; tahun: number }): string =>
  `${BULAN_TUNGGAKAN[b.bulan] ?? b.bulan} ${b.tahun}`
