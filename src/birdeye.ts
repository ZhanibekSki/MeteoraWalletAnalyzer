import axios, { AxiosInstance } from "axios";
import pRetry from "p-retry";
import chalk from "chalk";
import { BirdeyeTokenData } from "./types";

const BIRDEYE_BASE = "https://public-api.birdeye.so";
const SOL_PRICE_MINT = "So11111111111111111111111111111111111111112";

export class BirdeyeClient {
  private http: AxiosInstance;
  private cache = new Map<string, BirdeyeTokenData>();
  private solPriceCache: { price: number; ts: number } | null = null;

  constructor(apiKey: string) {
    this.http = axios.create({
      baseURL: BIRDEYE_BASE,
      headers: {
        "X-API-KEY": apiKey,
        "x-chain": "solana",
      },
      timeout: 15000,
    });
  }

  // ─── Get current SOL price in USD ─────────────────────────────────────────

  async getSolPrice(): Promise<number> {
    if (this.solPriceCache && Date.now() - this.solPriceCache.ts < 60000) {
      return this.solPriceCache.price;
    }
    try {
      const resp = await pRetry(
        () => this.http.get(`/defi/price?address=${SOL_PRICE_MINT}`),
        { retries: 3, minTimeout: 500 }
      );
      const price = resp.data?.data?.value ?? 0;
      this.solPriceCache = { price, ts: Date.now() };
      return price;
    } catch {
      return 150; // fallback
    }
  }

  // ─── Get token overview (current) ─────────────────────────────────────────

  async getTokenOverview(mint: string): Promise<BirdeyeTokenData | null> {
    if (this.cache.has(mint)) return this.cache.get(mint)!;

    try {
      const [overviewResp, priceResp] = await Promise.allSettled([
        pRetry(() => this.http.get(`/defi/token_overview?address=${mint}`), {
          retries: 3,
          minTimeout: 500,
        }),
        pRetry(() => this.http.get(`/defi/price?address=${mint}`), {
          retries: 3,
          minTimeout: 500,
        }),
      ]);

      let overview: any = {};
      if (overviewResp.status === "fulfilled") {
        overview = overviewResp.value.data?.data ?? {};
      }

      let currentPrice = 0;
      if (priceResp.status === "fulfilled") {
        currentPrice = priceResp.value.data?.data?.value ?? 0;
      }

      const data: BirdeyeTokenData = {
        mint,
        symbol: overview.symbol ?? "UNKNOWN",
        name: overview.name ?? "Unknown Token",
        decimals: overview.decimals ?? 6,
        priceUsd: currentPrice,
        mcUsd: overview.mc ?? 0,
        fdvUsd: overview.fdv ?? 0,
        volume24hUsd: overview.v24hUSD ?? overview.v24h ?? 0,
        priceChange24hPercent: overview.priceChange24hPercent ?? 0,
        liquidity: overview.liquidity ?? 0,
      };

      this.cache.set(mint, data);
      return data;
    } catch (e) {
      console.error(chalk.yellow(`  ⚠ Birdeye failed for ${mint.slice(0, 8)}...`));
      return null;
    }
  }

  // ─── Get historical price at timestamp ────────────────────────────────────

  async getHistoricalPrice(
    mint: string,
    timestamp: number
  ): Promise<number | null> {
    try {
      // Birdeye OHLCV endpoint — 1-min candles around timestamp
      const resp = await pRetry(
        () =>
          this.http.get("/defi/history_price", {
            params: {
              address: mint,
              address_type: "token",
              type: "1m",
              time_from: timestamp - 120,
              time_to: timestamp + 120,
            },
          }),
        { retries: 3, minTimeout: 500 }
      );
      const items: any[] = resp.data?.data?.items ?? [];
      if (items.length === 0) return null;
      // find closest
      let closest = items[0];
      for (const item of items) {
        if (Math.abs(item.unixTime - timestamp) < Math.abs(closest.unixTime - timestamp)) {
          closest = item;
        }
      }
      return closest.value ?? null;
    } catch {
      return null;
    }
  }

  // ─── Get token creation time ───────────────────────────────────────────────

  async getTokenCreationTime(mint: string): Promise<number | null> {
    try {
      const resp = await pRetry(
        () => this.http.get(`/defi/token_creation_info?address=${mint}`),
        { retries: 3, minTimeout: 500 }
      );
      return resp.data?.data?.creationTime ?? null;
    } catch {
      return null;
    }
  }

  // ─── Get volume at a historical timestamp ─────────────────────────────────

  async getHistoricalVolume(
    mint: string,
    timestamp: number
  ): Promise<number | null> {
    try {
      const resp = await pRetry(
        () =>
          this.http.get("/defi/history_price", {
            params: {
              address: mint,
              address_type: "token",
              type: "1H",
              time_from: timestamp - 86400,
              time_to: timestamp,
            },
          }),
        { retries: 2, minTimeout: 500 }
      );
      const items: any[] = resp.data?.data?.items ?? [];
      // sum last 24 candles as volume proxy
      return items.slice(-24).reduce((acc, i) => acc + (i.volume ?? 0), 0);
    } catch {
      return null;
    }
  }

  // ─── Enrich cycle with full Birdeye data ──────────────────────────────────

  async enrichToken(
    mint: string,
    entryTimestamp: number
  ): Promise<Partial<BirdeyeTokenData>> {
    const [overview, creationTime, priceAtEntry, volumeAtEntry] =
      await Promise.allSettled([
        this.getTokenOverview(mint),
        this.getTokenCreationTime(mint),
        this.getHistoricalPrice(mint, entryTimestamp),
        this.getHistoricalVolume(mint, entryTimestamp),
      ]);

    const base =
      overview.status === "fulfilled" && overview.value ? overview.value : {};

    const creation =
      creationTime.status === "fulfilled" ? creationTime.value : null;
    const priceEntry =
      priceAtEntry.status === "fulfilled" ? priceAtEntry.value : null;
    const volEntry =
      volumeAtEntry.status === "fulfilled" ? volumeAtEntry.value : null;

    const ageMinutes =
      creation != null
        ? Math.round((entryTimestamp - creation) / 60)
        : undefined;

    const solPrice = await this.getSolPrice();
    const mcAtEntry =
      priceEntry != null && (base as BirdeyeTokenData).mcUsd
        ? ((base as BirdeyeTokenData).mcUsd / ((base as BirdeyeTokenData).priceUsd || 1)) *
          priceEntry
        : 0;

    return {
      ...base,
      priceAtEntryUsd: priceEntry ?? undefined,
      mcAtEntryUsd: mcAtEntry,
      fdvAtEntryUsd: mcAtEntry * 1.0, // approximation; adjust if supply known
      volume24hAtEntryUsd: volEntry ?? undefined,
      ageMinutes,
    };
  }
}
