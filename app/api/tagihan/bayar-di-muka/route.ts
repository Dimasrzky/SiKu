import { NextRequest, NextResponse } from 'next/server'
import { bacaDiMuka, batalkanDiMuka, simpanDiMuka, type HasilServer } from '@/lib/bayarDiMukaServer'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'

// Bayar di muka (aturannya di lib/bayarDiMuka): GET membaca bulan yang belum tiba untuk satu
// siswa, POST mencatat pembayaran beserta tagihannya, DELETE membatalkan satu pembayaran.
// Setiap query di lib dibatasi ke sekolah akun yang login.

const balas = <T>(hasil: HasilServer<T>) => hasil.error !== null
  ? NextResponse.json({ data: null, error: hasil.error }, { status: hasil.status })
  : NextResponse.json({ data: hasil.data, error: null })

const tolak = (akses: { error: string; status: number }) =>
  NextResponse.json({ data: null, error: akses.error }, { status: akses.status })

/** ?siswa_id= */
export async function GET(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await bacaDiMuka(db, akses.sekolahId, req.nextUrl.searchParams.get('siswa_id')))
}

/** Isi permintaannya SimpanDiMuka */
export async function POST(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await simpanDiMuka(db, akses.sekolahId, akses.userId, await req.json().catch(() => null)))
}

/** ?pembayaran_id= */
export async function DELETE(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await batalkanDiMuka(db, akses.sekolahId, req.nextUrl.searchParams.get('pembayaran_id')))
}
