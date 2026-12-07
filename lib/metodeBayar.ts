// Metode pembayaran yang dicatat bendahara (masukan bendahara, keputusan user 7 Des 2026):
// orang tua bisa membayar QRIS, transfer, atau virtual account langsung di sekolah, jadi
// Catat Pembayaran Manual dan Edit Pembayaran menawarkan keempatnya. Metode hanya
// keterangan cara membayar — apakah uangnya lewat gateway SiKu dibaca dari `sumber`.
//
// Dipakai browser dan server — jangan mengimpor apa pun yang khusus server.

export const METODE_BAYAR = ['tunai', 'transfer', 'qris', 'va'] as const

export type MetodeBayar = (typeof METODE_BAYAR)[number]

export const LABEL_METODE_BAYAR: Record<MetodeBayar, string> = {
  tunai:    'Tunai',
  transfer: 'Transfer',
  qris:     'QRIS',
  va:       'Virtual Account',
}

/** Label untuk nilai apa pun yang tersimpan; yang tidak dikenal ditulis apa adanya */
export const labelMetodeBayar = (m: string | null | undefined): string =>
  !m ? '—' : metodeSah(m) ? LABEL_METODE_BAYAR[m] : m.charAt(0).toUpperCase() + m.slice(1)

export const metodeSah =(v: unknown): v is MetodeBayar =>
  typeof v === 'string' && (METODE_BAYAR as readonly string[]).includes(v)

/** Dibayar orang tua lewat tautan bayar SiKu (iPaymu) — selain itu masuk "Manual" */
export const lewatGateway = (p: { sumber: string | null; gateway_trx_id: string | null }): boolean =>
  p.sumber === 'gateway' || !!p.gateway_trx_id
