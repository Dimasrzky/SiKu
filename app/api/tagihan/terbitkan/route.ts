import { NextRequest, NextResponse } from 'next/server'
import { rahasiaCocok } from '@/lib/pengingat/permintaan'
import { createServiceClient } from '@/lib/supabase-service'
import { terbitkanSemuaSekolah } from '@/lib/terbitkanOtomatis'

/**
 * Penerbitan tagihan bulan berjalan untuk semua sekolah mitra aktif: dipanggil pg_cron
 * setiap hari pukul 00.05 WIB (lib/terbitkanOtomatis). Tidak mengirim pengingat.
 * Pemanggilnya mesin, dikenali dari CRON_SECRET (jalur publik di proxy.ts).
 */
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json({ data: null, error: 'CRON_SECRET belum diisi di server.' }, { status: 503 })
  }
  if (!rahasiaCocok(req.headers.get('Authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ data: null, error: 'Unauthorized' }, { status: 401 })
  }

  const hasil = await terbitkanSemuaSekolah(createServiceClient(), { idDemo: process.env.DEMO_SEKOLAH_ID?.trim() })
  if (hasil.error !== null) return NextResponse.json({ data: null, error: hasil.error }, { status: 500 })

  return NextResponse.json({ data: hasil.data, error: null })
}
