import { RawTransaction, MeteoraTxEvent, TokenBalance } from "./types";
import { WSOL_MINT } from "./rpc";

const LAMPORTS = 1_000_000_000;

// Known SOL-like mints
const SOL_MINTS = new Set([WSOL_MINT]);

export class MeteoraTxDecoder {
  // ─── Main entry: decode one raw tx into events ────────────────────────────

  decode(tx: RawTransaction): MeteoraTxEvent[] {
    const events: MeteoraTxEvent[] = [];

    for (const ix of tx.instructions) {
      const event: MeteoraTxEvent = {
        signature: tx.signature,
        blockTime: tx.blockTime,
        type: ix.type,
        poolAddress: this.findPoolAddress(ix.accounts, tx.accountKeys),
      };

      // Detect token mints involved
      const { tokenXMint, tokenYMint } = this.detectMints(tx);
      event.tokenXMint = tokenXMint;
      event.tokenYMint = tokenYMint;

      // Calculate SOL delta
      const solDelta = this.calcSolDelta(tx);
      event.solAmount = solDelta;

      // Calculate token amounts from balance changes
      const { tokenXAmount, tokenYAmount } = this.calcTokenAmounts(tx, tokenXMint, tokenYMint);
      event.tokenXAmount = tokenXAmount;
      event.tokenYAmount = tokenYAmount;

      // Estimate fees from logs
      const fees = this.parseFees(tx.logs);
      event.feeTokenX = fees.feeX;
      event.feeTokenY = fees.feeY;
      event.feeSol = fees.feeSol;

      // Bin info from logs
      const bins = this.parseBinInfo(tx.logs);
      event.binIdLower = bins.lower;
      event.binIdUpper = bins.upper;
      event.activeBinId = bins.active;

      events.push(event);
    }

    return events;
  }

  // ─── Find pool/position address (first non-wallet account) ───────────────

  private findPoolAddress(accounts: string[], accountKeys: string[]): string | undefined {
    // Pool is typically the 2nd or 3rd account in Meteora ixs
    return accounts[1] ?? accounts[0] ?? undefined;
  }

  // ─── Detect token mints from token balances ───────────────────────────────

  private detectMints(tx: RawTransaction): {
    tokenXMint?: string;
    tokenYMint?: string;
  } {
    const allBalances = [
      ...tx.preTokenBalances,
      ...tx.postTokenBalances,
    ];

    const mints = new Set<string>();
    for (const b of allBalances) {
      if (b.mint) mints.add(b.mint);
    }

    // SOL mint
    const solMint = [...mints].find((m) => SOL_MINTS.has(m));
    // Meme coin = non-SOL mint
    const memeMints = [...mints].filter((m) => !SOL_MINTS.has(m));

    return {
      tokenXMint: memeMints[0], // X = meme coin
      tokenYMint: solMint ?? WSOL_MINT, // Y = SOL
    };
  }

  // ─── Calculate net SOL change (lamports → SOL) ────────────────────────────

  private calcSolDelta(tx: RawTransaction): number {
    if (tx.preBalances.length === 0 || tx.postBalances.length === 0) return 0;
    // Index 0 = fee payer (wallet)
    const pre = tx.preBalances[0] ?? 0;
    const post = tx.postBalances[0] ?? 0;
    return (post - pre) / LAMPORTS;
  }

  // ─── Calculate token amounts from balance diffs ───────────────────────────

  private calcTokenAmounts(
    tx: RawTransaction,
    tokenXMint?: string,
    tokenYMint?: string
  ): { tokenXAmount: number; tokenYAmount: number } {
    const diffMap = new Map<string, number>();

    // Index pre balances by mint
    for (const b of tx.preTokenBalances) {
      const cur = diffMap.get(b.mint) ?? 0;
      diffMap.set(b.mint, cur - (b.uiTokenAmount.uiAmount ?? 0));
    }
    for (const b of tx.postTokenBalances) {
      const cur = diffMap.get(b.mint) ?? 0;
      diffMap.set(b.mint, cur + (b.uiTokenAmount.uiAmount ?? 0));
    }

    return {
      tokenXAmount: tokenXMint ? Math.abs(diffMap.get(tokenXMint) ?? 0) : 0,
      tokenYAmount: tokenYMint ? Math.abs(diffMap.get(tokenYMint) ?? 0) : 0,
    };
  }

  // ─── Parse bin IDs from Meteora logs ──────────────────────────────────────

  private parseBinInfo(logs: string[]): {
    lower?: number;
    upper?: number;
    active?: number;
  } {
    let lower: number | undefined;
    let upper: number | undefined;
    let active: number | undefined;

    for (const log of logs) {
      const lowerMatch = log.match(/lower_bin_id[:\s]+(-?\d+)/i);
      if (lowerMatch) lower = parseInt(lowerMatch[1]);

      const upperMatch = log.match(/upper_bin_id[:\s]+(-?\d+)/i);
      if (upperMatch) upper = parseInt(upperMatch[1]);

      const activeMatch = log.match(/active_bin_id[:\s]+(-?\d+)/i);
      if (activeMatch) active = parseInt(activeMatch[1]);

      // Alternative format
      const binRangeMatch = log.match(/bin_range[:\s]+\[(-?\d+),\s*(-?\d+)\]/i);
      if (binRangeMatch) {
        lower = parseInt(binRangeMatch[1]);
        upper = parseInt(binRangeMatch[2]);
      }
    }

    return { lower, upper, active };
  }

  // ─── Parse fee info from logs ─────────────────────────────────────────────

  private parseFees(logs: string[]): {
    feeX: number;
    feeY: number;
    feeSol: number;
  } {
    let feeX = 0;
    let feeY = 0;

    for (const log of logs) {
      const feeXMatch = log.match(/fee_x[:\s]+(\d+(?:\.\d+)?)/i);
      if (feeXMatch) feeX = parseFloat(feeXMatch[1]);

      const feeYMatch = log.match(/fee_y[:\s]+(\d+(?:\.\d+)?)/i);
      if (feeYMatch) feeY = parseFloat(feeYMatch[1]);
    }

    return { feeX, feeY, feeSol: feeY }; // Y assumed to be SOL
  }
}

// ─── Convert bin ID difference to % price change ──────────────────────────────
// Meteora uses bin step (basis points per bin, default 100 = 1%)
export function binIdToPercent(binDelta: number, binStep: number = 100): number {
  return (Math.pow(1 + binStep / 10000, binDelta) - 1) * 100;
}
