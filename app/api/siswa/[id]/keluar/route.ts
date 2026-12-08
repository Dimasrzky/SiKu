import { NextRequest, NextResponse } from 'next/server'
import { aktifkanKembali, bacaPratinjauKeluar, keluarkanSiswa, type HasilServer } from '@/lib/keluarSiswaServer'
import { sekolahPemanggil } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'

// Siswa pindah / keluar (aturannya di lib/keluarSiswa): GET pratinjau tagihan yang akan
// dihapus (?tanggal=YYYY-MM-DD&tagih_bulan_keluar=1|0), POST mengeluarkan siswa (IsianKeluar),
// DELETE mengaktifkan kembali siswa pindah/keluar ({ kelas_id }). Sekolahnya selalu dari
// akun yang login, bukan dari permintaan.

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
  const q = req.nextUrl.searchParams
  return balas(await bacaPratinjauKeluar(db, akses.sekolahId, (await params).id, q.get('tanggal'), q.get('tagih_bulan_keluar')))
}

export async function POST(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await keluarkanSiswa(db, akses.sekolahId, akses.userId, (await params).id, await req.json().catch(() => null)))
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const db    = createServiceClient()
  const akses = await sekolahPemanggil(db, req.headers.get('Authorization'))
  if (akses.error !== null) return tolak(akses)
  return balas(await aktifkanKembali(db, akses.sekolahId, (await params).id, await req.json().catch(() => null)))
}
