import fs from "fs";
import path from "path";
import { AnalysisResult, TradingCycle, AiExportCycle } from "./types";

// ─── Export full analysis JSON ─────────────────────────────────────────────────

export function exportFullJson(result: AnalysisResult, outputDir: string): string {
  ensureDir(outputDir);
  const filePath = path.join(outputDir, "cycles-full.json");
  const data = {
    ...result,
    cycles: result.cycles.map((c) => ({
      ...c,
      events: undefined, // strip raw events for cycles-full too; keep addEvents etc
    })),
  };
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
  return filePath;
}

// ─── Export AI-optimized JSON ──────────────────────────────────────────────────

export function exportAiJson(result: AnalysisResult, outputDir: string): string {
  ensureDir(outputDir);
  const filePath = path.join(outputDir, "cycles-export.json");

  const aiCycles: AiExportCycle[] = result.cycles.map((c) => ({
    cycleId: c.cycleId,
    entryTimestamp: c.entryTimestamp,
    memecoinMint: c.memecoinMint,
    memecoinSymbol: c.birdeyeData?.symbol ?? "UNKNOWN",
    ageAtEntryMinutes: c.birdeyeData?.ageMinutes ?? 0,
    mcAtEntryUsd: c.birdeyeData?.mcAtEntryUsd ?? 0,
    fdvAtEntryUsd: c.birdeyeData?.fdvAtEntryUsd ?? 0,
    volume24hAtEntryUsd: c.birdeyeData?.volume24hAtEntryUsd ?? 0,
    binRangePercentLower: roundTo(c.binRangePercentLower, 2),
    binRangePercentUpper: roundTo(c.binRangePercentUpper, 2),
    holdTimeMinutes: c.holdTimeMinutes,
    exitPriceChangePercent: roundTo(c.exitPriceChangePercent, 2),
    volumeDropPercentDuringHold: c.volumeDropPercentDuringHold != null
      ? roundTo(c.volumeDropPercentDuringHold, 2)
      : null,
    pnlSol: roundTo(c.pnlSol, 4),
    pnlPercent: roundTo(c.pnlPercent, 2),
    exitTriggerHypothesis: c.exitTriggerHypothesis,
  }));

  fs.writeFileSync(filePath, JSON.stringify(aiCycles, null, 2), "utf-8");
  return filePath;
}

// ─── Export Markdown report ────────────────────────────────────────────────────

export function exportMarkdown(result: AnalysisResult, outputDir: string): string {
  ensureDir(outputDir);
  const filePath = path.join(outputDir, "report.md");
  const md = buildMarkdown(result);
  fs.writeFileSync(filePath, md, "utf-8");
  return filePath;
}

function buildMarkdown(r: AnalysisResult): string {
  const p = r.patterns;
  const dateRange = [r.fromDate, r.toDate].filter(Boolean).join(" → ") || "All time";

  const lines: string[] = [
    `# 🔬 MeteoraWalletAnalyzer — Analysis Report`,
    ``,
    `**Wallet:** \`${r.walletAddress}\`  `,
    `**Analyzed at:** ${r.analyzedAt}  `,
    `**Date range:** ${dateRange}  `,
    `**Transactions scanned:** ${r.totalTransactions} total / ${r.meteoraTransactions} Meteora`,
    ``,
    `---`,
    ``,
    `## 📊 Summary`,
    ``,
    `| Metric | Value |`,
    `|--------|-------|`,
    `| Total cycles | ${p.totalCycles} |`,
    `| Profitable cycles | ${p.profitableCycles} (${p.winRate.toFixed(1)}%) |`,
    `| Total PnL | ${p.totalPnlSol.toFixed(4)} SOL |`,
    `| Avg PnL per cycle | ${p.avgPnlPercent.toFixed(2)}% |`,
    `| Median PnL | ${p.medianPnlPercent.toFixed(2)}% |`,
    `| Avg position size | ${p.entry.avgSolPerPosition.toFixed(3)} SOL |`,
    ``,
    `---`,
    ``,
    `## 📐 Bin Range Strategy`,
    ``,
    `| Parameter | Min | Mean | Max |`,
    `|-----------|-----|------|-----|`,
    `| Lower bound % | ${p.binRange.lowerMin.toFixed(1)}% | ${p.binRange.lowerMean.toFixed(1)}% | ${p.binRange.lowerMax.toFixed(1)}% |`,
    `| Upper bound % | ${p.binRange.upperMin.toFixed(1)}% | ${p.binRange.upperMean.toFixed(1)}% | ${p.binRange.upperMax.toFixed(1)}% |`,
    ``,
    `---`,
    ``,
    `## 🎯 Entry Pattern`,
    ``,
    `| Parameter | P10 | P90 |`,
    `|-----------|-----|-----|`,
    `| Token age at entry | ${p.entry.preferredTokenAgeRangeMinutes[0]} min | ${p.entry.preferredTokenAgeRangeMinutes[1]} min |`,
    `| MC at entry | $${formatNum(p.entry.preferredMcRangeUsd[0])} | $${formatNum(p.entry.preferredMcRangeUsd[1])} |`,
    `| Volume 24h at entry | $${formatNum(p.entry.preferredVolume24hRangeUsd[0])} | $${formatNum(p.entry.preferredVolume24hRangeUsd[1])} |`,
    ``,
    `---`,
    ``,
    `## 🚪 Exit Pattern`,
    ``,
    `| Metric | Value |`,
    `|--------|-------|`,
    `| Avg hold time | ${p.exit.avgHoldTimeMinutes.toFixed(0)} min |`,
    `| Median hold time | ${p.exit.medianHoldTimeMinutes.toFixed(0)} min |`,
    `| P90 hold time | ${p.exit.p90HoldTimeMinutes.toFixed(0)} min |`,
    ``,
    `### Exit Trigger Distribution`,
    ``,
    ...Object.entries(p.exit.triggerDistribution).map(
      ([k, v]) => `- **${k}**: ${v} (${p.totalCycles > 0 ? ((v / p.totalCycles) * 100).toFixed(1) : 0}%)`
    ),
    ``,
    `---`,
    ``,
    `## 📋 All Cycles`,
    ``,
    `| # | Token | Entry | Hold | PnL SOL | PnL % | Exit Trigger |`,
    `|---|-------|-------|------|---------|-------|--------------|`,
    ...r.cycles.map((c) => {
      const symbol = c.birdeyeData?.symbol ?? c.memecoinMint.slice(0, 8) + "...";
      const entry = c.entryTimestamp.slice(0, 16).replace("T", " ");
      const pnlSign = c.pnlSol >= 0 ? "+" : "";
      return `| ${c.cycleId} | ${symbol} | ${entry} | ${c.holdTimeMinutes}m | ${pnlSign}${c.pnlSol.toFixed(4)} | ${pnlSign}${c.pnlPercent.toFixed(2)}% | ${c.exitTriggerHypothesis} |`;
    }),
    ``,
    `---`,
    ``,
    `*Generated by MeteoraWalletAnalyzer v3.0*`,
  ];

  return lines.join("\n");
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function roundTo(n: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function formatNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
