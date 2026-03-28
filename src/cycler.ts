import dayjs from "dayjs";
import {
  MeteoraTxEvent,
  TradingCycle,
  ExitTriggerHypothesis,
} from "./types";
import { binIdToPercent } from "./decoder";
import { WSOL_MINT } from "./rpc";

// ─── Group events into cycles per pool ────────────────────────────────────────
// Logic: SOL out (addLiquidity) → ... → SOL in (removeLiquidity) = one cycle

export class CycleBuilder {
  private cycleCounter = 0;

  buildCycles(events: MeteoraTxEvent[]): TradingCycle[] {
    // Sort by time ascending
    const sorted = [...events].sort((a, b) => a.blockTime - b.blockTime);

    // Group by pool + memecoin
    const byPool = new Map<string, MeteoraTxEvent[]>();
    for (const ev of sorted) {
      const key = `${ev.poolAddress ?? "unknown"}::${ev.tokenXMint ?? "unknown"}`;
      if (!byPool.has(key)) byPool.set(key, []);
      byPool.get(key)!.push(ev);
    }

    const cycles: TradingCycle[] = [];

    for (const [key, poolEvents] of byPool) {
      const poolCycles = this.buildPoolCycles(poolEvents);
      cycles.push(...poolCycles);
    }

    return cycles.sort((a, b) =>
      dayjs(a.entryTimestamp).unix() - dayjs(b.entryTimestamp).unix()
    );
  }

  private buildPoolCycles(events: MeteoraTxEvent[]): TradingCycle[] {
    const cycles: TradingCycle[] = [];
    let openAdds: MeteoraTxEvent[] = [];
    let middleEvents: MeteoraTxEvent[] = [];
    let removes: MeteoraTxEvent[] = [];
    let swaps: MeteoraTxEvent[] = [];

    const flush = () => {
      if (openAdds.length === 0) return;

      const cycle = this.buildOneCycle(openAdds, removes, swaps, middleEvents);
      if (cycle) cycles.push(cycle);

      openAdds = [];
      middleEvents = [];
      removes = [];
      swaps = [];
    };

    for (const ev of events) {
      if (ev.type === "addLiquidity") {
        // If we already have removes, this is a new cycle
        if (removes.length > 0) flush();
        openAdds.push(ev);
      } else if (ev.type === "removeLiquidity") {
        if (openAdds.length > 0) removes.push(ev);
      } else if (ev.type === "swap") {
        swaps.push(ev);
      } else {
        middleEvents.push(ev);
      }
    }

    // Flush remaining open cycle
    if (openAdds.length > 0 && removes.length > 0) flush();

    return cycles;
  }

  private buildOneCycle(
    addEvents: MeteoraTxEvent[],
    removeEvents: MeteoraTxEvent[],
    swapEvents: MeteoraTxEvent[],
    otherEvents: MeteoraTxEvent[]
  ): TradingCycle | null {
    if (addEvents.length === 0) return null;

    const firstAdd = addEvents[0];
    const lastRemove =
      removeEvents.length > 0
        ? removeEvents[removeEvents.length - 1]
        : addEvents[addEvents.length - 1]; // incomplete cycle

    const entryTs = firstAdd.blockTime;
    const exitTs = lastRemove.blockTime;
    const holdTimeMinutes = Math.round((exitTs - entryTs) / 60);

    // ── SOL accounting ───────────────────────────────────────────────────────
    const solDeposited = addEvents.reduce(
      (acc, ev) => acc + Math.abs(ev.solAmount ?? 0),
      0
    );
    const solWithdrawn = removeEvents.reduce(
      (acc, ev) => acc + Math.abs(ev.solAmount ?? 0),
      0
    );
    const totalFeesSol = [...addEvents, ...removeEvents].reduce(
      (acc, ev) => acc + (ev.feeSol ?? 0),
      0
    );

    const pnlSol = solWithdrawn - solDeposited + totalFeesSol;
    const pnlPercent = solDeposited > 0 ? (pnlSol / solDeposited) * 100 : 0;

    // ── Bin range ────────────────────────────────────────────────────────────
    const allBinLowers = [...addEvents, ...removeEvents]
      .map((e) => e.binIdLower)
      .filter((v): v is number => v != null);
    const allBinUppers = [...addEvents, ...removeEvents]
      .map((e) => e.binIdUpper)
      .filter((v): v is number => v != null);
    const activeBin =
      firstAdd.activeBinId ?? firstAdd.binIdLower ?? 0;

    const binIdLower = allBinLowers.length > 0 ? Math.min(...allBinLowers) : 0;
    const binIdUpper = allBinUppers.length > 0 ? Math.max(...allBinUppers) : 0;

    const binRangePercentLower = binIdToPercent(binIdLower - activeBin);
    const binRangePercentUpper = binIdToPercent(binIdUpper - activeBin);

    // ── Exit price change ────────────────────────────────────────────────────
    // Approximated: if removedLiquidity & price moved, estimate from SOL ratio
    const exitPriceChangePercent =
      solDeposited > 0
        ? ((solWithdrawn - solDeposited) / solDeposited) * 100
        : 0;

    // ── Exit trigger hypothesis ──────────────────────────────────────────────
    const exitTriggerHypothesis = this.hypothesizeExitTrigger(
      exitPriceChangePercent,
      holdTimeMinutes,
      binRangePercentUpper
    );

    this.cycleCounter++;

    return {
      cycleId: this.cycleCounter,
      poolAddress: firstAdd.poolAddress ?? "unknown",
      memecoinMint: firstAdd.tokenXMint ?? "unknown",
      tokenYMint: firstAdd.tokenYMint ?? WSOL_MINT,

      entryTimestamp: dayjs.unix(entryTs).toISOString(),
      exitTimestamp: dayjs.unix(exitTs).toISOString(),
      holdTimeMinutes,

      solDeposited,
      solWithdrawn,
      totalFeesSol,
      pnlSol,
      pnlPercent,

      binIdLower,
      binIdUpper,
      binRangePercentLower,
      binRangePercentUpper,

      exitTriggerHypothesis,
      exitPriceChangePercent,
      volumeDropPercentDuringHold: null, // filled later from Birdeye

      events: [...addEvents, ...removeEvents, ...swapEvents, ...otherEvents],
      addEvents,
      removeEvents,
      swapEvents,
    };
  }

  // ─── Simple heuristic for exit trigger ────────────────────────────────────

  private hypothesizeExitTrigger(
    priceChange: number,
    holdMinutes: number,
    upperBinPct: number
  ): ExitTriggerHypothesis {
    // If price moved up near/above upper bin: likely hit upper bound
    if (priceChange >= upperBinPct * 0.8 && upperBinPct > 0) {
      return "upper_bin_hit";
    }
    // Very short hold (<15 min): likely stop-loss or immediate exit
    if (holdMinutes < 15 && priceChange < -5) {
      return "stop_loss";
    }
    // Long hold (>240 min) with small price change: time-based
    if (holdMinutes > 240 && Math.abs(priceChange) < 10) {
      return "time_based";
    }
    // Multiple removes: partial exit
    return "unknown";
  }
}
