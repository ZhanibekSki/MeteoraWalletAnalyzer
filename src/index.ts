#!/usr/bin/env node

import { program } from "commander";
import chalk from "chalk";
import path from "path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import customParseFormat from "dayjs/plugin/customParseFormat";

dayjs.extend(utc);
dayjs.extend(customParseFormat);

import { MeteoraAnalyzer } from "./analyzer";
import { exportFullJson, exportAiJson, exportMarkdown } from "./exporter";
import { CliOptions } from "./types";

program
  .name("meteora-analyze")
  .description(
    "Reverse-engineer Meteora DLMM trading bot logic via on-chain wallet analysis"
  )
  .version("3.0.0")
  .requiredOption("-w, --wallet <address>", "Solana wallet address to analyze")
  .option(
    "--rpc <url>",
    "Solana RPC URL",
    process.env.RPC_URL ?? "https://api.mainnet-beta.solana.com"
  )
  .option(
    "--limit <number>",
    "Max transactions to fetch",
    (v) => parseInt(v),
    5000
  )
  .option("--output <dir>", "Output directory", "./output")
  .option(
    "--from-date <YYYY-MM-DD>",
    "Analyze transactions from this date (UTC, inclusive)"
  )
  .option(
    "--to-date <YYYY-MM-DD>",
    "Analyze transactions up to this date (UTC, inclusive)"
  )
  .option(
    "--birdeye-key <key>",
    "Birdeye API key (or set BIRDEYE_API_KEY env var)",
    process.env.BIRDEYE_API_KEY
  )
  .option("--export-json", "Export AI-optimized cycles-export.json", false)
  .addHelpText(
    "after",
    `
${chalk.bold("Examples:")}
  ${chalk.cyan("# Analyze last 1000 txns:")}
  meteora-analyze --wallet 7xKX... --limit 1000

  ${chalk.cyan("# Analyze specific date range:")}
  meteora-analyze --wallet 7xKX... --from-date 2026-01-01 --to-date 2026-03-15

  ${chalk.cyan("# Full analysis with Birdeye + AI export:")}
  meteora-analyze --wallet 7xKX... \\
    --birdeye-key YOUR_KEY \\
    --from-date 2026-02-01 \\
    --export-json \\
    --output ./my-analysis
    `
  );

program.parse(process.argv);
const opts = program.opts();

// ─── Validate dates ────────────────────────────────────────────────────────────

function validateDate(dateStr: string | undefined, label: string): void {
  if (!dateStr) return;
  const parsed = dayjs.utc(dateStr, "YYYY-MM-DD", true);
  if (!parsed.isValid()) {
    console.error(
      chalk.red(`✗ Invalid ${label}: "${dateStr}". Expected format: YYYY-MM-DD`)
    );
    process.exit(1);
  }
}

validateDate(opts.fromDate, "--from-date");
validateDate(opts.toDate, "--to-date");

if (opts.fromDate && opts.toDate) {
  const from = dayjs.utc(opts.fromDate);
  const to = dayjs.utc(opts.toDate);
  if (from.isAfter(to)) {
    console.error(chalk.red("✗ --from-date must be before --to-date"));
    process.exit(1);
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const options: CliOptions = {
  wallet: opts.wallet,
  rpc: opts.rpc,
  limit: opts.limit,
  output: path.resolve(opts.output),
  fromDate: opts.fromDate,
  toDate: opts.toDate,
  birdeyeKey: opts.birdeyeKey,
  exportJson: opts.exportJson,
};

(async () => {
  try {
    const analyzer = new MeteoraAnalyzer(options);
    const result = await analyzer.run(options);

    // ── Exports ────────────────────────────────────────────────────────────
    console.log(chalk.bold("💾 Saving outputs..."));

    const jsonPath = exportFullJson(result, options.output);
    console.log(chalk.green(`  ✓ Full JSON:     ${jsonPath}`));

    const mdPath = exportMarkdown(result, options.output);
    console.log(chalk.green(`  ✓ Markdown:      ${mdPath}`));

    if (options.exportJson) {
      const aiPath = exportAiJson(result, options.output);
      console.log(chalk.green(`  ✓ AI export:     ${aiPath}`));
    }

    console.log(chalk.bold.cyan(`\n✅ Analysis complete! Files saved to: ${options.output}\n`));
  } catch (err) {
    console.error(chalk.red("\n✗ Fatal error:"), err);
    process.exit(1);
  }
})();
