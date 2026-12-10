export function explorerHref(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

export function explorerTxHref(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}
