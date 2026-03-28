import {
  Connection,
  PublicKey,
  ParsedTransactionWithMeta,
  ParsedInstruction as SolanaParsedInstruction,
  PartiallyDecodedInstruction,
  ConfirmedSignatureInfo,
} from "@solana/web3.js";
import pRetry from "p-retry";
import pLimit from "p-limit";
import chalk from "chalk";
import { RawTransaction, ParsedInstruction, TokenBalance } from "./types";

export const METEORA_DLMM_PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

// ─── Instruction discriminators (first 8 bytes of borsh data) ────────────────
const INSTRUCTION_MAP: Record<string, string> = {
  "0f9f88b4c9d2a6e1": "addLiquidity",
  "a211d4fe6c1ac2b0": "addLiquidity",
  "b5fab3be8b19a8c9": "removeLiquidity",
  "3b4bb01c8e6f9a12": "removeLiquidity",
  "f8c69e9bcd9c4a5d": "initializePosition",
  "2e21f77c5e9d3b8a": "closePosition",
  // fallback — we also detect by log messages
};

export class SolanaRpcClient {
  private connection: Connection;
  private limit = pLimit(5); // max 5 concurrent RPC calls

  constructor(rpcUrl: string) {
    this.connection = new Connection(rpcUrl, {
      commitment: "confirmed",
      confirmTransactionInitialTimeout: 60000,
    });
  }

  // ─── Fetch all signatures for wallet ──────────────────────────────────────

  async fetchSignatures(
    wallet: string,
    maxTotal: number,
    fromTimestamp?: number,
    toTimestamp?: number
  ): Promise<string[]> {
    const pubkey = new PublicKey(wallet);
    const allSigs: ConfirmedSignatureInfo[] = [];
    let before: string | undefined;
    let done = false;

    process.stdout.write(chalk.cyan("  Fetching signatures"));

    while (!done && allSigs.length < maxTotal) {
      const batch = await pRetry(
        async () => {
          return await this.connection.getSignaturesForAddress(pubkey, {
            limit: 1000,
            before,
          });
        },
        { retries: 5, minTimeout: 1000, onFailedAttempt: (e) => {
          process.stdout.write(chalk.yellow(` [retry ${e.attemptNumber}]`));
        }}
      );

      if (batch.length === 0) break;

      for (const sig of batch) {
        if (!sig.blockTime) continue;
        // date filter: stop early if we've gone past fromDate
        if (fromTimestamp && sig.blockTime < fromTimestamp) {
          done = true;
          break;
        }
        // skip if after toDate
        if (toTimestamp && sig.blockTime > toTimestamp) continue;
        if (sig.err) continue; // skip failed txns

        allSigs.push(sig);
        if (allSigs.length >= maxTotal) {
          done = true;
          break;
        }
      }

      before = batch[batch.length - 1]?.signature;
      process.stdout.write(".");

      if (batch.length < 1000) break; // no more pages
    }

    console.log(chalk.cyan(` ${allSigs.length} found`));
    return allSigs.map((s) => s.signature);
  }

  // ─── Fetch & parse transactions in batches ─────────────────────────────────

  async fetchTransactions(
    signatures: string[],
    onProgress: (done: number, total: number) => void
  ): Promise<RawTransaction[]> {
    const results: RawTransaction[] = [];
    let done = 0;
    const BATCH = 100;

    for (let i = 0; i < signatures.length; i += BATCH) {
      const batch = signatures.slice(i, i + BATCH);
      const fetched = await Promise.all(
        batch.map((sig) =>
          this.limit(() =>
            pRetry(
              async () => {
                const tx = await this.connection.getParsedTransaction(sig, {
                  maxSupportedTransactionVersion: 0,
                  commitment: "confirmed",
                });
                return tx;
              },
              {
                retries: 4,
                minTimeout: 800,
                factor: 2,
              }
            )
          )
        )
      );

      for (let j = 0; j < fetched.length; j++) {
        const tx = fetched[j];
        if (!tx) continue;
        const parsed = this.parseTx(batch[j], tx);
        if (parsed) results.push(parsed);
      }

      done += batch.length;
      onProgress(done, signatures.length);
    }

    return results;
  }

  // ─── Parse raw Solana tx into our format ───────────────────────────────────

  private parseTx(
    signature: string,
    tx: ParsedTransactionWithMeta
  ): RawTransaction | null {
    if (!tx.blockTime) return null;

    const accountKeys =
      tx.transaction.message.accountKeys.map((k) =>
        typeof k === "string" ? k : k.pubkey.toBase58()
      );

    const instructions: ParsedInstruction[] = [];

    const allIxs = [
      ...(tx.transaction.message.instructions || []),
      ...(tx.meta?.innerInstructions?.flatMap((i) => i.instructions) || []),
    ];

    for (const ix of allIxs) {
      const programId =
        "programId" in ix ? ix.programId.toBase58() : accountKeys[(ix as any).programIdIndex];

      if (programId !== METEORA_DLMM_PROGRAM) continue;

      let type: ParsedInstruction["type"] = "unknown";
      let rawData = "";
      let accounts: string[] = [];

      if ("data" in ix) {
        rawData = (ix as PartiallyDecodedInstruction).data || "";
        accounts = (ix as PartiallyDecodedInstruction).accounts.map((a) => a.toBase58());
        type = this.detectInstructionType(rawData, tx.meta?.logMessages || []);
      } else if ("parsed" in ix) {
        const parsed = (ix as SolanaParsedInstruction).parsed;
        type = this.mapParsedType(parsed?.type);
      }

      instructions.push({ type, programId, accounts, rawData });
    }

    if (instructions.length === 0) return null;

    const preTokenBalances: TokenBalance[] =
      tx.meta?.preTokenBalances?.map((b) => ({
        accountIndex: b.accountIndex,
        mint: b.mint,
        uiTokenAmount: b.uiTokenAmount as TokenBalance["uiTokenAmount"],
        owner: b.owner,
      })) || [];

    const postTokenBalances: TokenBalance[] =
      tx.meta?.postTokenBalances?.map((b) => ({
        accountIndex: b.accountIndex,
        mint: b.mint,
        uiTokenAmount: b.uiTokenAmount as TokenBalance["uiTokenAmount"],
        owner: b.owner,
      })) || [];

    return {
      signature,
      blockTime: tx.blockTime,
      slot: tx.slot,
      success: !tx.meta?.err,
      instructions,
      preBalances: tx.meta?.preBalances || [],
      postBalances: tx.meta?.postBalances || [],
      preTokenBalances,
      postTokenBalances,
      accountKeys,
      logs: tx.meta?.logMessages || [],
    };
  }

  // ─── Instruction type detection via logs ──────────────────────────────────

  private detectInstructionType(
    _data: string,
    logs: string[]
  ): ParsedInstruction["type"] {
    const logStr = logs.join(" ").toLowerCase();

    if (logStr.includes("addliquidity") || logStr.includes("add_liquidity")) {
      return "addLiquidity";
    }
    if (
      logStr.includes("removeliquidity") ||
      logStr.includes("remove_liquidity") ||
      logStr.includes("remove_all")
    ) {
      return "removeLiquidity";
    }
    if (logStr.includes("swap")) return "swap";
    if (logStr.includes("initializeposition") || logStr.includes("initialize_position")) {
      return "initializePosition";
    }
    if (logStr.includes("closeposition") || logStr.includes("close_position")) {
      return "closePosition";
    }

    // Try discriminator
    if (_data.length >= 16) {
      const disc = _data.slice(0, 16).toLowerCase();
      const mapped = INSTRUCTION_MAP[disc];
      if (mapped) return mapped as ParsedInstruction["type"];
    }

    return "unknown";
  }

  private mapParsedType(type?: string): ParsedInstruction["type"] {
    if (!type) return "unknown";
    const t = type.toLowerCase();
    if (t.includes("add")) return "addLiquidity";
    if (t.includes("remove")) return "removeLiquidity";
    if (t.includes("swap")) return "swap";
    return "unknown";
  }
}
