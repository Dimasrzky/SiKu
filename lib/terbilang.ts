// Angka dalam kata Bahasa Indonesia untuk kwitansi: 1.250.000 → "satu juta dua ratus lima
// puluh ribu". Bilangan bulat saja (rupiah tanpa sen).

const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']

const TINGKAT: [number, string][] = [
  [1e12, 'triliun'],
  [1e9,  'miliar'],
  [1e6,  'juta'],
]

function ucap(n: number): string {
  if (n < 12)   return SATUAN[n]
  if (n < 20)   return `${SATUAN[n - 10]} belas`
  if (n < 100)  return `${SATUAN[Math.floor(n / 10)]} puluh ${ucap(n % 10)}`
  if (n < 200)  return `seratus ${ucap(n - 100)}`
  if (n < 1000) return `${SATUAN[Math.floor(n / 100)]} ratus ${ucap(n % 100)}`
  if (n < 2000) return `seribu ${ucap(n - 1000)}`
  if (n < 1e6)  return `${ucap(Math.floor(n / 1000))} ribu ${ucap(n % 1000)}`
  for (const [nilai, nama] of TINGKAT) {
    if (n >= nilai) return `${ucap(Math.floor(n / nilai))} ${nama} ${ucap(n % nilai)}`
  }
  return ''
}

/** 1250000 → "satu juta dua ratus lima puluh ribu"; 0 → "nol" */
export function terbilang(angka: number): string {
  const n = Math.floor(Math.abs(angka))
  if (n === 0) return 'nol'
  return ucap(n).replace(/\s+/g, ' ').trim()
}

/** 1250000 → "Satu juta dua ratus lima puluh ribu rupiah" */
export function terbilangRupiah(angka: number): string {
  const kata = terbilang(angka)
  return `${kata.charAt(0).toUpperCase()}${kata.slice(1)} rupiah`
}
