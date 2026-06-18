import { Keypair, PublicKey, TransactionInstruction, type Commitment } from '@solana/web3.js';
/** Deployed Quiver escrow program (devnet default). */
export declare const DEFAULT_PROGRAM_ID = "6vp8SVnqvVKvjefhucEjiQkN43sJuLqViHU5oe6ia2XD";
/** Demo provider payout wallet (escrow on MVP; real provider routing is off-chain). */
export declare const DEFAULT_DEMO_PROVIDER = "6kKKr18U7YBSeQ5p3XCUzE6U9pDCd4Yoi9XSHM2P268t";
/** Rough SOL/USD for the MVP escrow amount (no price feed yet). */
export declare const DEMO_SOL_USD = 150;
/** Random u64 job id. */
export declare function randomJobId(): bigint;
/** USD → lamports for the demo escrow amount. */
export declare function usdToLamports(usd: number, solUsd?: number): bigint;
/** Build the deposit_funds instruction (escrow `lamports` for `provider`). */
export declare function depositFundsIx(params: {
    programId: PublicKey;
    user: PublicKey;
    jobId: bigint;
    lamports: bigint;
    provider: PublicKey;
}): TransactionInstruction;
/** Sign + send a deposit_funds tx with a Keypair signer. Returns the signature. */
export declare function depositOnChain(args: {
    rpcUrl?: string;
    commitment?: Commitment;
    programId?: string;
    provider?: string;
    signer: Keypair;
    jobId: bigint;
    lamports: bigint;
}): Promise<string>;
