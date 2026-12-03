export const WALLET_KEY = "wallet";

type WalletKey = { toString(): string };

type PhantomProvider = {
  isPhantom?: boolean;
  connect(): Promise<{ publicKey: WalletKey }>;
  signTransaction<T>(transaction: T): Promise<T>;
};

function provider(): PhantomProvider | null {
  const solana = (window as unknown as { solana?: PhantomProvider }).solana;
  if (!solana?.isPhantom) return null;
  return solana;
}

export function savedWallet(): string {
  const current = window.localStorage.getItem(WALLET_KEY);
  if (current) return current;
  const previous = window.localStorage.getItem("sorak_wallet");
  if (!previous) return "";
  window.localStorage.setItem(WALLET_KEY, previous);
  window.localStorage.removeItem("sorak_wallet");
  return previous;
}

export async function connectWallet(): Promise<string> {
  const phantom = provider();
  if (!phantom) {
    throw new Error("Install Phantom, then connect the wallet.");
  }
  const connected = await phantom.connect();
  const key = connected.publicKey.toString();
  window.localStorage.setItem(WALLET_KEY, key);
  window.dispatchEvent(new Event("wallet-changed"));
  return key;
}

export async function signTransfer(wallet: string, treasury: string, lamports: number, blockhash: string): Promise<string> {
  const phantom = provider();
  if (!phantom) {
    throw new Error("Install Phantom, then connect the wallet.");
  }
  const web3 = await import("@solana/web3.js");
  const from = new web3.PublicKey(wallet);
  const transaction = new web3.Transaction({
    feePayer: from,
    blockhash: blockhash as import("@solana/web3.js").TransactionBlockhashCtor["blockhash"],
    lastValidBlockHeight: 300,
  });
  transaction.add(web3.SystemProgram.transfer({ fromPubkey: from, toPubkey: new web3.PublicKey(treasury), lamports }));
  const signed = await phantom.signTransaction(transaction);
  const raw = await signed.serialize();
  let binary = "";
  raw.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}
