'use client'

import { Building2, CreditCard, QrCode, Wallet, type LucideIcon } from 'lucide-react'
import { LABEL_METODE_BAYAR, METODE_BAYAR, type MetodeBayar } from '@/lib/metodeBayar'

// Pilihan metode di Catat Pembayaran Manual dan Edit Pembayaran (keputusan user 7 Des 2026)

const IKON: Record<MetodeBayar, LucideIcon> = { tunai: Wallet, transfer: Building2, qris: QrCode, va: CreditCard }

export function PilihMetode({ nilai, ubah, terkunci = false }: {
  /** null = belum ada yang dipilih (metode lama di luar daftar) */
  nilai:     MetodeBayar | null
  ubah:      (m: MetodeBayar) => void
  terkunci?: boolean
}) {
  return (
    <div role="radiogroup" aria-label="Metode pembayaran"
      style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.5rem' }}>
      {METODE_BAYAR.map(m => {
        const Ikon  = IKON[m]
        const aktif = nilai === m
        return (
          <button key={m} type="button" role="radio" aria-checked={aktif} disabled={terkunci}
            onClick={() => ubah(m)}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', minWidth: 0,
              padding: '0.55rem 0.4rem', borderRadius: 10, fontFamily: 'inherit', fontSize: '0.78rem', fontWeight: 700,
              border: `1.5px solid ${aktif ? '#1A2C4E' : '#E2E8F0'}`,
              background: aktif ? '#1A2C4E' : '#fff', color: aktif ? '#fff' : '#475569',
              cursor: terkunci ? 'not-allowed' : 'pointer', opacity: terkunci ? 0.6 : 1,
            }}>
            <Ikon size={15} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {m === 'va' ? 'VA' : LABEL_METODE_BAYAR[m]}
            </span>
          </button>
        )
      })}
    </div>
  )
}
