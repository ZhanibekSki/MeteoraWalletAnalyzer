import chalk from "chalk";
import cliProgress from "cli-progress";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);

import { SolanaRpcClient } from "./rpc";
import { MeteoraTxDecoder } from "./decoder";
import { CycleBuilder } from "./cycler";
import { BirdeyeClient } from "./birdeye";
import { analyzePatterns } from "./patterns";
import {
  CliOptions,
  AnalysisResult,
  MeteoraTxEvent,
  TradingCycle,
} from "./types";

export class MeteoraAnalyzer {
  private rpc: SolanaRpcClient;
  private decoder: MeteoraTxDecoder;
  private cycler: CycleBuilder;
  private birdeye: BirdeyeClient | null;

  constructor(options: CliOptions) {
    this.rpc = new SolanaRpcClient(options.rpc);
    this.decoder = new MeteoraTxDecoder();
    this.cycler = new CycleBuilder();
    this.birdeye =
      options.birdeyeKey ? new BirdeyeClient(options.birdeyeKey) : null;
  }

  async run(options: CliOptions): Promise<AnalysisResult> {
    console.log(chalk.bold.cyan("\n╔══════════════════════════════════════════╗"));
    console.log(chalk.bold.cyan("║   MeteoraWalletAnalyzer v3.0              ║"));
    console.log(chalk.bold.cyan("╚══════════════════════════════════════════╝\n"));

    console.log(chalk.white(`  Wallet:  ${chalk.yellow(options.wallet)}`));
    console.log(chalk.white(`  RPC:     ${chalk.gray(options.rpc)}`));
    if (options.fromDate) console.log(chalk.white(`  From:    ${chalk.green(options.fromDate)}`));
    if (options.toDate) console.log(chalk.white(`  To:      ${chalk.green(options.toDate)}`));
    console.log("");

    // ── Date range ────────────────────────────────────────────────────────────
    const fromTimestamp = options.fromDate
      ? dayjs.utc(options.fromDate).startOf("day").unix()
      : undefined;
    const toTimestamp = options.toDate
      ? dayjs.utc(options.toDate).endOf("day").unix()
      : undefined;

    // ── Step 1: Fetch signatures ──────────────────────────────────────────────
    console.log(chalk.bold("📡 Step 1/5: Fetching transaction signatures..."));
    const signatures = await this.rpc.fetchSignatures(
      options.wallet,
      options.limit,
      fromTimestamp,
      toTimestamp
    );
    console.log(chalk.green(`  ✓ ${signatures.length} signatures to process\n`));

    if (signatures.length === 0) {
      console.log(chalk.yellow("  No transactions found in date range."));
      return this.emptyResult(options);
    }

    // ── Step 2: Fetch full transaction data ──────────────────────────────────
    console.log(chalk.bold("📥 Step 2/5: Fetching transaction data..."));
    const progressBar = new cliProgress.SingleBar(
      {
        format: `  {bar} {percentage}% | {value}/{total} txns | ETA: {eta}s`,
        barCompleteChar: "█",
        barIncompleteChar: "░",
        hideCursor: true,
      },
      cliProgress.Presets.shades_classic
    );
    progressBar.start(signatures.length, 0);

    const rawTxns = await this.rpc.fetchTransactions(
      signatures,
      (done, total) => progressBar.update(done)
    );
    progressBar.stop();
    console.log(chalk.green(`  ✓ ${rawTxns.length} Meteora transactions decoded\n`));

    // ── Step 3: Decode into events ───────────────────────────────────────────
    console.log(chalk.bold("🔬 Step 3/5: Decoding Meteora instructions..."));
    const allEvents: MeteoraTxEvent[] = [];
    for (const tx of rawTxns) {
      const events = this.decoder.decode(tx);
      allEvents.push(...events);
    }
    console.log(chalk.green(`  ✓ ${allEvents.length} Meteora events extracted\n`));

    // ── Step 4: Build cycles ──────────────────────────────────────────────────
    console.log(chalk.bold("🔄 Step 4/5: Grouping into trading cycles..."));
    const cycles = this.cycler.buildCycles(allEvents);
    console.log(chalk.green(`  ✓ ${cycles.length} complete cycles found\n`));

    // ── Step 4b: Enrich with Birdeye ─────────────────────────────────────────
    if (this.birdeye && cycles.length > 0) {
      console.log(chalk.bold("🐦 Enriching with Birdeye data..."));
      await this.enrichCyclesWithBirdeye(cycles);
      console.log(chalk.green("  ✓ Birdeye enrichment complete\n"));
    }

    // ── Step 5: Pattern analysis ──────────────────────────────────────────────
    console.log(chalk.bold("🧠 Step 5/5: Analyzing patterns..."));
    const patterns = analyzePatterns(cycles);

    console.log(chalk.green(`  ✓ Analysis complete\n`));
    this.printSummary(patterns);

    return {
      walletAddress: options.wallet,
      analyzedAt: dayjs.utc().toISOString(),
      fromDate: options.fromDate,
      toDate: options.toDate,
      totalTransactions: signatures.length,
      meteoraTransactions: rawTxns.length,
      cycles,
      patterns,
    };
  }

  private async enrichCyclesWithBirdeye(cycles: TradingCycle[]): Promise<void> {
    if (!this.birdeye) return;

    const bar = new cliProgress.SingleBar(
      {
        format: `  {bar} {percentage}% | {value}/{total} tokens`,
        barCompleteChar: "█",
        barIncompleteChar: "░",
        hideCursor: true,
      },
      cliProgress.Presets.shades_classic
    );
    bar.start(cycles.length, 0);

    for (let i = 0; i < cycles.length; i++) {
      const cycle = cycles[i];
      try {
        const entryTs = dayjs(cycle.entryTimestamp).unix();
        const enriched = await this.birdeye!.enrichToken(cycle.memecoinMint, entryTs);
        cycle.birdeyeData = enriched as any;

        // Try to compute volume drop
        if (cycle.birdeyeData?.volume24hAtEntryUsd && cycle.birdeyeData.volume24hUsd) {
          const drop =
            ((cycle.birdeyeData.volume24hAtEntryUsd - cycle.birdeyeData.volume24hUsd) /
              cycle.birdeyeData.volume24hAtEntryUsd) *
            100;
          cycle.volumeDropPercentDuringHold = drop > 0 ? roundTo(drop, 2) : null;

          // Refine exit hypothesis if volume drop is significant
          if (cycle.volumeDropPercentDuringHold != null && cycle.volumeDropPercentDuringHold > 30) {
            cycle.exitTriggerHypothesis = "volume_drop";
          }
        }
      } catch {
        // Birdeye failed — continue
      }
      bar.update(i + 1);
      await sleep(120); // stay under rate limits
    }
    bar.stop();
  }

  private printSummary(p: ReturnType<typeof analyzePatterns>): void {
    console.log(chalk.bold.white("\n┌─────────── RESULTS ──────────────┐"));
    console.log(
      chalk.white(`│ Cycles:    `) +
      chalk.yellow(`${p.totalCycles} total`) +
      chalk.white(` / `) +
      chalk.green(`${p.profitableCycles} profitable`)
    );
    console.log(
      chalk.white(`│ Win rate:  `) + chalk.cyan(`${p.winRate.toFixed(1)}%`)
    );
    console.log(
      chalk.white(`│ Total PnL: `) +
      (p.totalPnlSol >= 0
        ? chalk.green(`+${p.totalPnlSol.toFixed(4)} SOL`)
        : chalk.red(`${p.totalPnlSol.toFixed(4)} SOL`))
    );
    console.log(
      chalk.white(`│ Avg PnL:   `) +
      (p.avgPnlPercent >= 0
        ? chalk.green(`+${p.avgPnlPercent.toFixed(2)}%`)
        : chalk.red(`${p.avgPnlPercent.toFixed(2)}%`))
    );
    console.log(
      chalk.white(`│ Bin range: `) +
      chalk.magenta(`[${p.binRange.lowerMean.toFixed(1)}%, +${p.binRange.upperMean.toFixed(1)}%] avg`)
    );
    console.log(
      chalk.white(`│ Avg hold:  `) + chalk.blue(`${p.exit.avgHoldTimeMinutes.toFixed(0)} min`)
    );
    console.log(chalk.bold.white("└──────────────────────────────────┘\n"));
  }

  private emptyResult(options: CliOptions): AnalysisResult {
    return {
      walletAddress: options.wallet,
      analyzedAt: dayjs.utc().toISOString(),
      fromDate: options.fromDate,
      toDate: options.toDate,
      totalTransactions: 0,
      meteoraTransactions: 0,
      cycles: [],
      patterns: analyzePatterns([]),
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function roundTo(n: number, d: number): number {
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}
