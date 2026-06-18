// On-chain helpers for the Quiver escrow program (Solana). Used by submit().
// Builds the deposit_funds instruction manually (no IDL) and signs with a Keypair.
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, sendAndConfirmTransaction, clusterApiUrl,
  type Commitment,
} from '@solana/web3.js';
import { Buffer } from 'buffer';

/** Deployed Quiver escrow program (devnet default). */
export const DEFAULT_PROGRAM_ID = '6vp8SVnqvVKvjefhucEjiQkN43sJuLqViHU5oe6ia2XD';
/** Demo provider payout wallet (escrow on MVP; real provider routing is off-chain). */
export const DEFAULT_DEMO_PROVIDER = '6kKKr18U7YBSeQ5p3XCUzE6U9pDCd4Yoi9XSHM2P268t';
/** Rough SOL/USD for the MVP escrow amount (no price feed yet). */
export const DEMO_SOL_USD = 150;

// Anchor discriminator for `deposit_funds`: sha256("global:deposit_funds")[..8]
const DISC_DEPOSIT = Buffer.from([202, 39, 52, 211, 53, 20, 250, 88]);

function u64le(v: bigint | number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
}

/** Random u64 job id. */
export function randomJobId(): bigint {
  const hi = BigInt(Math.floor(Math.random() * 0xffffffff));
  const lo = BigInt(Math.floor(Math.random() * 0xffffffff));
  return (hi << 32n) | lo;
}

/** USD → lamports for the demo escrow amount. */
export function usdToLamports(usd: number, solUsd: number = DEMO_SOL_USD): bigint {
  const sol = usd / solUsd;
  return BigInt(Math.max(1, Math.round(sol * 1e9)));
}

function configPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('config')], programId)[0];
}
function jobPda(programId: PublicKey, user: PublicKey, jobId: bigint): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('job'), user.toBuffer(), u64le(jobId)],
    programId,
  )[0];
}

/** Build the deposit_funds instruction (escrow `lamports` for `provider`). */
export function depositFundsIx(params: {
  programId: PublicKey;
  user: PublicKey;
  jobId: bigint;
  lamports: bigint;
  provider: PublicKey;
}): TransactionInstruction {
  const { programId, user, jobId, lamports, provider } = params;
  const data = Buffer.concat([DISC_DEPOSIT, u64le(jobId), u64le(lamports), provider.toBuffer()]);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: configPda(programId), isSigner: false, isWritable: false },
      { pubkey: jobPda(programId, user, jobId), isSigner: false, isWritable: true },
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

/** Sign + send a deposit_funds tx with a Keypair signer. Returns the signature. */
export async function depositOnChain(args: {
  rpcUrl?: string;
  commitment?: Commitment;
  programId?: string;
  provider?: string;
  signer: Keypair;
  jobId: bigint;
  lamports: bigint;
}): Promise<string> {
  const commitment = args.commitment ?? 'confirmed';
  const connection = new Connection(args.rpcUrl ?? clusterApiUrl('devnet'), commitment);
  const ix = depositFundsIx({
    programId: new PublicKey(args.programId ?? DEFAULT_PROGRAM_ID),
    user: args.signer.publicKey,
    jobId: args.jobId,
    lamports: args.lamports,
    provider: new PublicKey(args.provider ?? DEFAULT_DEMO_PROVIDER),
  });
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(commitment);
  const tx = new Transaction({ feePayer: args.signer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  return sendAndConfirmTransaction(connection, tx, [args.signer], { commitment });
}
