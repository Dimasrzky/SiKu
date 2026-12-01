import { NextRequest, NextResponse } from 'next/server'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { periksaPotonganSebelumnya, terapkanPotonganSebelumnya } from '@/lib/potonganSebelumnyaServer'
import { createServiceClient } from '@/lib/supabase-service'

// Potongan untuk tagihan bulan sebelumnya (aturannya di lib/potonganSebelumnya).
// `periksa` hanya membaca — memakai POST karena daftar siswanya bisa terlalu panjang untuk
// URL; `terapkan` menulis komponen yang dipilih bendahara. Isi permintaannya
// PermintaanPotongan, dan setiap query di lib dibatasi ke sekolah akun yang login.

export async function POST(req: NextRequest) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return NextResponse.json({ data: null, error: akses.error }, { status: akses.status })

  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || (body.aksi !== 'periksa' && body.aksi !== 'terapkan')) {
    return NextResponse.json({ data: null, error: 'Permintaan tidak valid.' }, { status: 400 })
  }

  const hasil = body.aksi === 'periksa'
    ? await periksaPotonganSebelumnya(db, akses.sekolahId, body)
    : await terapkanPotonganSebelumnya(db, akses.sekolahId, body.pilihan)
  if (hasil.error !== null) return NextResponse.json({ data: null, error: hasil.error }, { status: hasil.status })
  return NextResponse.json({ data: hasil.data, error: null })
}
