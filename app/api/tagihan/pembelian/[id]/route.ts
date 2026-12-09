import { NextRequest, NextResponse } from 'next/server'
import { hapusPembelian, ubahPembelian, type HasilServer } from '@/lib/pembelianServer'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'

// Ubah (PATCH) dan hapus (DELETE) satu pembelian yang belum dibayar (lib/pembelian)

type Params = { params: Promise<{ id: string }> }

const balas = <T>(hasil: HasilServer<T>) => hasil.error !== null
  ? NextResponse.json({ data: null, error: hasil.error }, { status: hasil.status })
  : NextResponse.json({ data: hasil.data, error: null }, { headers: { 'Cache-Control': 'no-store' } })

const tolak = (akses: { error: string; status: number }) =>
  NextResponse.json({ data: null, error: akses.error }, { status: akses.status })

export async function PATCH(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await ubahPembelian(db, akses.sekolahId, (await params).id, await req.json().catch(() => null)))
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await hapusPembelian(db, akses.sekolahId, (await params).id))
}
