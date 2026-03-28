import {
  TradingCycle,
  AnalysisPatterns,
  BinRangePattern,
  EntryPattern,
  ExitPattern,
  ExitTriggerHypothesis,
} from "./types";

export function analyzePatterns(cycles: TradingCycle[]): AnalysisPatterns {
  if (cycles.length === 0) {
    return emptyPatterns();
  }

  const profitable = cycles.filter((c) => c.pnlSol > 0);

  return {
    binRange: analyzeBinRanges(cycles),
    entry: analyzeEntryPatterns(cycles),
    exit: analyzeExitPatterns(cycles),
    winRate: cycles.length > 0 ? (profitable.length / cycles.length) * 100 : 0,
    avgPnlPercent: mean(cycles.map((c) => c.pnlPercent)),
    medianPnlPercent: median(cycles.map((c) => c.pnlPercent)),
    totalPnlSol: cycles.reduce((acc, c) => acc + c.pnlSol, 0),
    totalCycles: cycles.length,
    profitableCycles: profitable.length,
  };
}

function analyzeBinRanges(cycles: TradingCycle[]): BinRangePattern {
  const lowers = cycles.map((c) => c.binRangePercentLower);
  const uppers = cycles.map((c) => c.binRangePercentUpper);

  return {
    lowerMin: Math.min(...lowers),
    lowerMax: Math.max(...lowers),
    lowerMean: mean(lowers),
    upperMin: Math.min(...uppers),
    upperMax: Math.max(...uppers),
    upperMean: mean(uppers),
  };
}

function analyzeEntryPatterns(cycles: TradingCycle[]): EntryPattern {
  const withBirdeye = cycles.filter((c) => c.birdeyeData?.ageMinutes != null);
  const ages = withBirdeye.map((c) => c.birdeyeData!.ageMinutes!);
  const mcs = withBirdeye.map((c) => c.birdeyeData?.mcAtEntryUsd ?? 0).filter((v) => v > 0);
  const vols = withBirdeye.map((c) => c.birdeyeData?.volume24hAtEntryUsd ?? 0).filter((v) => v > 0);
  const sols = cycles.map((c) => c.solDeposited).filter((v) => v > 0);

  return {
    preferredTokenAgeRangeMinutes: ages.length > 0
      ? [percentile(ages, 10), percentile(ages, 90)]
      : [0, 0],
    preferredMcRangeUsd: mcs.length > 0
      ? [percentile(mcs, 10), percentile(mcs, 90)]
      : [0, 0],
    preferredVolume24hRangeUsd: vols.length > 0
      ? [percentile(vols, 10), percentile(vols, 90)]
      : [0, 0],
    avgSolPerPosition: sols.length > 0 ? mean(sols) : 0,
  };
}

function analyzeExitPatterns(cycles: TradingCycle[]): ExitPattern {
  const triggerTypes: ExitTriggerHypothesis[] = [
    "upper_bin_hit",
    "volume_drop",
    "time_based",
    "stop_loss",
    "partial_exit",
    "unknown",
  ];

  const triggerDistribution = Object.fromEntries(
    triggerTypes.map((t) => [
      t,
      cycles.filter((c) => c.exitTriggerHypothesis === t).length,
    ])
  ) as Record<ExitTriggerHypothesis, number>;

  const holds = cycles.map((c) => c.holdTimeMinutes).filter((v) => v > 0);

  return {
    triggerDistribution,
    avgHoldTimeMinutes: mean(holds),
    medianHoldTimeMinutes: median(holds),
    p90HoldTimeMinutes: percentile(holds, 90),
  };
}

// ─── Stats helpers ────────────────────────────────────────────────────────────

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function emptyPatterns(): AnalysisPatterns {
  return {
    binRange: {
      lowerMin: 0, lowerMax: 0, lowerMean: 0,
      upperMin: 0, upperMax: 0, upperMean: 0,
    },
    entry: {
      preferredTokenAgeRangeMinutes: [0, 0],
      preferredMcRangeUsd: [0, 0],
      preferredVolume24hRangeUsd: [0, 0],
      avgSolPerPosition: 0,
    },
    exit: {
      triggerDistribution: {
        upper_bin_hit: 0,
        volume_drop: 0,
        time_based: 0,
        stop_loss: 0,
        partial_exit: 0,
        unknown: 0,
      },
      avgHoldTimeMinutes: 0,
      medianHoldTimeMinutes: 0,
      p90HoldTimeMinutes: 0,
    },
    winRate: 0,
    avgPnlPercent: 0,
    medianPnlPercent: 0,
    totalPnlSol: 0,
    totalCycles: 0,
    profitableCycles: 0,
  };
}
