import { NextRequest, NextResponse } from 'next/server'
import { catatPembelian, daftarPembelian, type HasilServer } from '@/lib/pembelianServer'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'

// Pembelian komponen per pembelian (aturannya di lib/pembelian): GET daftar pembelian
// sekolah, POST mencatat pembelian baru ke tagihan bulan berjalan siswa. Sekolahnya selalu
// dari akun yang login, bukan dari permintaan.

const balas = <T>(hasil: HasilServer<T>) => hasil.error !== null
  ? NextResponse.json({ data: null, error: hasil.error }, { status: hasil.status })
  : NextResponse.json({ data: hasil.data, error: null }, { headers: { 'Cache-Control': 'no-store' } })

const tolak = (akses: { error: string; status: number }) =>
  NextResponse.json({ data: null, error: akses.error }, { status: akses.status })

export async function GET(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await daftarPembelian(db, akses.sekolahId))
}

export async function POST(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await catatPembelian(db, akses.sekolahId, await req.json().catch(() => null)))
}
