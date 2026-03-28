// ─── CLI Options ────────────────────────────────────────────────────────────

export interface CliOptions {
  wallet: string;
  rpc: string;
  limit: number;
  output: string;
  fromDate?: string;
  toDate?: string;
  birdeyeKey?: string;
  exportJson: boolean;
}

// ─── Raw Transaction Layer ───────────────────────────────────────────────────

export type InstructionType =
  | "addLiquidity"
  | "removeLiquidity"
  | "swap"
  | "initializePosition"
  | "closePosition"
  | "unknown";

export interface ParsedInstruction {
  type: InstructionType;
  programId: string;
  accounts: string[];
  rawData: string;
}

export interface RawTransaction {
  signature: string;
  blockTime: number;
  slot: number;
  success: boolean;
  instructions: ParsedInstruction[];
  preBalances: number[];
  postBalances: number[];
  preTokenBalances: TokenBalance[];
  postTokenBalances: TokenBalance[];
  accountKeys: string[];
  logs: string[];
}

export interface TokenBalance {
  accountIndex: number;
  mint: string;
  uiTokenAmount: {
    uiAmount: number | null;
    decimals: number;
    amount: string;
  };
  owner?: string;
}

// ─── Decoded Meteora Events ──────────────────────────────────────────────────

export interface MeteoraTxEvent {
  signature: string;
  blockTime: number;
  type: InstructionType;
  poolAddress?: string;
  tokenXMint?: string;   // meme coin
  tokenYMint?: string;   // SOL or USDC
  tokenXAmount?: number;
  tokenYAmount?: number;
  solAmount?: number;    // net SOL in/out
  binIdLower?: number;
  binIdUpper?: number;
  activeBinId?: number;
  liqShareMinted?: number;
  liqShareBurned?: number;
  feeTokenX?: number;
  feeTokenY?: number;
  feeSol?: number;
}

// ─── Trading Cycle ───────────────────────────────────────────────────────────

export type ExitTriggerHypothesis =
  | "upper_bin_hit"
  | "volume_drop"
  | "time_based"
  | "stop_loss"
  | "partial_exit"
  | "unknown";

export interface TradingCycle {
  cycleId: number;
  poolAddress: string;
  memecoinMint: string;
  tokenYMint: string;           // usually SOL WSOL address

  // Timing
  entryTimestamp: string;       // ISO 8601
  exitTimestamp: string;        // ISO 8601
  holdTimeMinutes: number;

  // Position sizing
  solDeposited: number;
  solWithdrawn: number;
  totalFeesSol: number;
  pnlSol: number;
  pnlPercent: number;

  // Bin range
  binIdLower: number;
  binIdUpper: number;
  binRangePercentLower: number; // % below entry price
  binRangePercentUpper: number; // % above entry price

  // Exit analysis
  exitTriggerHypothesis: ExitTriggerHypothesis;
  exitPriceChangePercent: number;
  volumeDropPercentDuringHold: number | null;

  // Raw events
  events: MeteoraTxEvent[];
  addEvents: MeteoraTxEvent[];
  removeEvents: MeteoraTxEvent[];
  swapEvents: MeteoraTxEvent[];

  // Birdeye enrichment
  birdeyeData?: BirdeyeTokenData;
}

// ─── Birdeye ─────────────────────────────────────────────────────────────────

export interface BirdeyeTokenData {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  priceUsd: number;
  mcUsd: number;
  fdvUsd: number;
  volume24hUsd: number;
  priceChange24hPercent: number;
  liquidity: number;
  // At-entry snapshot (if historical available)
  priceAtEntryUsd?: number;
  mcAtEntryUsd?: number;
  fdvAtEntryUsd?: number;
  volume24hAtEntryUsd?: number;
  ageMinutes?: number;          // token age at entry
}

// ─── AI Export Format ────────────────────────────────────────────────────────

export interface AiExportCycle {
  cycleId: number;
  entryTimestamp: string;
  memecoinMint: string;
  memecoinSymbol: string;
  ageAtEntryMinutes: number;
  mcAtEntryUsd: number;
  fdvAtEntryUsd: number;
  volume24hAtEntryUsd: number;
  binRangePercentLower: number;
  binRangePercentUpper: number;
  holdTimeMinutes: number;
  exitPriceChangePercent: number;
  volumeDropPercentDuringHold: number | null;
  pnlSol: number;
  pnlPercent: number;
  exitTriggerHypothesis: string;
}

// ─── Pattern Analysis ────────────────────────────────────────────────────────

export interface BinRangePattern {
  lowerMin: number;
  lowerMax: number;
  lowerMean: number;
  upperMin: number;
  upperMax: number;
  upperMean: number;
}

export interface EntryPattern {
  preferredTokenAgeRangeMinutes: [number, number];
  preferredMcRangeUsd: [number, number];
  preferredVolume24hRangeUsd: [number, number];
  avgSolPerPosition: number;
}

export interface ExitPattern {
  triggerDistribution: Record<ExitTriggerHypothesis, number>;
  avgHoldTimeMinutes: number;
  medianHoldTimeMinutes: number;
  p90HoldTimeMinutes: number;
}

export interface AnalysisPatterns {
  binRange: BinRangePattern;
  entry: EntryPattern;
  exit: ExitPattern;
  winRate: number;
  avgPnlPercent: number;
  medianPnlPercent: number;
  totalPnlSol: number;
  totalCycles: number;
  profitableCycles: number;
}

// ─── Full Analysis Result ────────────────────────────────────────────────────

export interface AnalysisResult {
  walletAddress: string;
  analyzedAt: string;
  fromDate?: string;
  toDate?: string;
  totalTransactions: number;
  meteoraTransactions: number;
  cycles: TradingCycle[];
  patterns: AnalysisPatterns;
}
