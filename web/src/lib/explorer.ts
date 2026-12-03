const LOCAL_RPC = "http://127.0.0.1:8080/rpc";

export function explorerHref(address: string): string {
  const rpc = encodeURIComponent(LOCAL_RPC);
  return `https://explorer.solana.com/address/${address}?cluster=custom&customUrl=${rpc}`;
}
