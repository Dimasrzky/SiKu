import { NextRequest, NextResponse } from 'next/server'
import { bacaEditPembayaran, hapusPembayaran, ubahPembayaran, type HasilServer } from '@/lib/editPembayaranServer'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'

// Edit dan hapus pembayaran yang dicatat bendahara (aturannya di lib/editPembayaran): GET
// membaca isi form, PATCH menyimpan perubahan (UbahPembayaran), DELETE menghapus
// (HapusPembayaran). Sekolahnya selalu dari akun yang login, bukan dari permintaan.

type Params = { params: Promise<{ id: string }> }

const balas = <T>(hasil: HasilServer<T>) => hasil.error !== null
  ? NextResponse.json({ data: null, error: hasil.error }, { status: hasil.status })
  : NextResponse.json({ data: hasil.data, error: null }, { headers: { 'Cache-Control': 'no-store' } })

const tolak = (akses: { error: string; status: number }) =>
  NextResponse.json({ data: null, error: akses.error }, { status: akses.status })

export async function GET(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await bacaEditPembayaran(db, akses.sekolahId, (await params).id))
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await ubahPembayaran(db, akses.sekolahId, akses.userId, (await params).id, await req.json().catch(() => null)))
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await hapusPembayaran(db, akses.sekolahId, akses.userId, (await params).id, await req.json().catch(() => null)))
}
