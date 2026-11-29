// Aturan menambah, mengganti, dan mengedit tahun ajaran — dipakai form Tahun Ajaran dan
// /api/tahun-ajaran.
//
// Tahun ajaran AKTIF selalu diedit di baris yang sama, tidak pernah dihapus lalu dibuat
// ulang (ditemukan 29 Nov 2026). Baris baru kehilangan kenaikan_kelas_pada — satu-satunya
// pencegah kenaikan kelas dijalankan dua kali (fungsi jalankan_naik_kelas) — dan
// memutuskan tagihan.tahun_ajaran_id. Namanya juga kunci paket dan komponen tagihan.
//
// Tahun ajaran yang belum aktif dan belum diarsipkan dianggap MENDATANG, dan otomatis
// diaktifkan begitu tanggal mulainya tiba (yang sedang aktif diarsipkan). Karena itu tahun
// ajaran lama tidak boleh masuk lewat jalur ini: ia langsung dianggap sudah mulai dan
// menggantikan tahun ajaran yang sedang berjalan (ditemukan 29 Nov 2026). Tunggakan tahun
// ajaran lama dimasukkan lewat Input Tunggakan, tanpa membuat tahun ajarannya.
//
// Berkas ini dipakai browser dan server — jangan mengimpor apa pun yang khusus server.

export interface RentangTahunAjaran {
  tanggal_mulai:   string
  tanggal_selesai: string
}

export interface IsianTahunAjaran extends RentangTahunAjaran {
  nama:                    string
  semester_ganjil_mulai:   string
  semester_ganjil_selesai: string
  semester_genap_mulai:    string
  semester_genap_selesai:  string
}

/**
 * 'YYYY-MM-DD' dari kolom tanggal database atau isian form. Kolomnya timestamptz, jadi
 * nilainya membawa jam ("2026-07-13T00:00:00+00:00") — <input type="date"> menolaknya dan
 * tampil kosong kalau tidak dipotong dulu.
 */
export const tanggalSaja = (iso: unknown): string => typeof iso === 'string' ? iso.slice(0, 10) : ''

/** Tanggal kalender yang benar-benar ada, 'YYYY-MM-DD' */
function tanggalSah(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/**
 * Hanya tahun ajaran yang mulai SESUDAH tahun ajaran aktif yang boleh menggantikannya.
 * Mulai di tanggal yang sama berarti periode yang sama dibuat dua kali.
 */
export const bolehMenggantikan = (
  calon: Pick<RentangTahunAjaran, 'tanggal_mulai'>,
  aktif: Pick<RentangTahunAjaran, 'tanggal_mulai'> | null,
): boolean => !aktif || tanggalSaja(calon.tanggal_mulai) > tanggalSaja(aktif.tanggal_mulai)

/**
 * Alasan tahun ajaran mendatang tidak boleh disimpan; null kalau boleh. `hariIni` =
 * tanggal kalender WIB, 'YYYY-MM-DD'. Yang sudah mulai tapi belum selesai tetap boleh:
 * sekolah sering membuat tahun ajaran barunya beberapa hari sesudah dimulai.
 */
export function pesanTahunAjaranMendatang(
  calon:   RentangTahunAjaran,
  aktif:   Pick<RentangTahunAjaran, 'tanggal_mulai'> | null,
  hariIni: string,
): string | null {
  const mulai   = tanggalSaja(calon.tanggal_mulai)
  const selesai = tanggalSaja(calon.tanggal_selesai)
  if (!tanggalSah(mulai) || !tanggalSah(selesai)) return 'Tanggal tahun ajaran tidak valid.'
  if (selesai <= mulai) return 'Tanggal selesai harus setelah tanggal mulai.'
  if (selesai < hariIni) {
    return 'Tahun ajaran ini sudah selesai, jadi tidak bisa ditambahkan. Untuk tunggakan tahun ajaran lama, pakai Input Tunggakan di Tagihan Aktif.'
  }
  if (!bolehMenggantikan(calon, aktif)) {
    return 'Tanggal mulai harus sesudah tanggal mulai tahun ajaran yang sedang aktif.'
  }
  return null
}

// ── Mengedit tahun ajaran aktif (keputusan user 29 Nov 2026) ─────────────────

/** Yang membatasi edit tahun ajaran aktif, dibaca server (GET /api/tahun-ajaran) */
export interface KunciEditAktif {
  /** Sudah ada paket, komponen, atau tagihan — semuanya dicocokkan lewat nama atau bulannya */
  namaTerkunci:    boolean
  /** Bulan tagihan paling akhir di tahun ajaran ini; terisi = tanggal mulai terkunci */
  tagihanTerakhir: { bulan: number; tahun: number } | null
  /** Tahun ajaran mendatang terdekat */
  mendatang:       { nama: string; tanggal_mulai: string } | null
}

const bulanTanggal = (tanggal: string): number => Number(tanggal.slice(0, 4)) * 12 + Number(tanggal.slice(5, 7))

/**
 * Alasan edit tahun ajaran aktif ditolak; null kalau boleh. Aturan selain keabsahan
 * tanggal hanya berlaku untuk isian yang BERUBAH, supaya keadaan lama yang kurang pas
 * tidak menghalangi perbaikan bagian lain.
 */
export function pesanEditAktif(
  baru:  IsianTahunAjaran,
  lama:  RentangTahunAjaran & { nama: string },
  kunci: KunciEditAktif,
): string | null {
  const mulai   = tanggalSaja(baru.tanggal_mulai)
  const selesai = tanggalSaja(baru.tanggal_selesai)
  const semester = [
    [baru.semester_ganjil_mulai, baru.semester_ganjil_selesai],
    [baru.semester_genap_mulai,  baru.semester_genap_selesai],
  ].map(s => s.map(tanggalSaja))

  if (typeof baru.nama !== 'string' || !baru.nama.trim()) return 'Nama tahun ajaran wajib diisi.'
  if (!tanggalSah(mulai) || !tanggalSah(selesai)) return 'Tanggal tahun ajaran tidak valid.'
  if (selesai <= mulai) return 'Tanggal selesai harus setelah tanggal mulai.'
  if (semester.flat().some(t => !tanggalSah(t))) return 'Tanggal semester tidak valid.'

  if (kunci.namaTerkunci && baru.nama.trim() !== lama.nama.trim()) {
    return 'Nama tahun ajaran tidak bisa diganti karena sudah dipakai paket, komponen, atau tagihan.'
  }
  const mulaiBerubah   = mulai !== tanggalSaja(lama.tanggal_mulai)
  const selesaiBerubah = selesai !== tanggalSaja(lama.tanggal_selesai)
  if (kunci.tagihanTerakhir && mulaiBerubah) {
    return 'Tanggal mulai tidak bisa diubah karena sudah ada tagihan di tahun ajaran ini.'
  }
  if (kunci.tagihanTerakhir && selesaiBerubah
    && bulanTanggal(selesai) < kunci.tagihanTerakhir.tahun * 12 + kunci.tagihanTerakhir.bulan) {
    return 'Tanggal selesai tidak boleh sebelum bulan tagihan terakhir.'
  }
  // Juga untuk tanggal mulai: kalau melewati tahun ajaran mendatang, yang mendatang tidak
  // akan pernah diaktifkan (bolehMenggantikan)
  if (kunci.mendatang && (mulaiBerubah || selesaiBerubah) && selesai >= tanggalSaja(kunci.mendatang.tanggal_mulai)) {
    return `Tanggal selesai harus sebelum tahun ajaran ${kunci.mendatang.nama} dimulai.`
  }
  // Paling akhir: di form, akhir semester genap mengikuti tanggal selesai, jadi tanggal
  // selesai yang terlalu awal harus menyebut penyebabnya sendiri, bukan urutan semester
  if (semester.some(([a, b]) => b < a)) return 'Tanggal selesai semester tidak boleh sebelum tanggal mulainya.'
  return null
}
