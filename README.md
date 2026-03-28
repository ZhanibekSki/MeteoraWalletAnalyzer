# 🔬 MeteoraWalletAnalyzer v3.0

> **Reverse-engineer Meteora DLMM trading bot logic via on-chain wallet analysis**

Полный анализ стратегии любого кошелька, работающего с [Meteora DLMM](https://meteora.ag/). Декодирует инструкции, группирует транзакции в торговые циклы, строит паттерны входа/выхода и экспортирует данные для ИИ-анализа.

---

## ✨ Возможности

- **Фильтрация по датам** — `--from-date` и `--to-date` (UTC)
- **Полное декодирование** всех Meteora DLMM инструкций (addLiquidity, removeLiquidity, swap, initializePosition, closePosition)
- **Группировка в циклы** SOL → LP → SOL с расчётом PnL
- **Bin range анализ** — вычисление % диапазонов относительно активного бина
- **Birdeye интеграция** — возраст токена, MC, FDV, Volume24h на момент входа
- **Паттерн-анализ** — win rate, avg hold time, exit trigger hypotheses
- **3 формата экспорта:**
  - `cycles-full.json` — полные данные всех циклов
  - `cycles-export.json` — чистый массив для LLM/Grok/Claude (через `--export-json`)
  - `report.md` — Markdown отчёт с таблицами

---

## 🚀 Установка

```bash
git clone https://github.com/you/MeteoraWalletAnalyzer
cd MeteoraWalletAnalyzer

npm install

# Скопируй и заполни .env
cp .env.example .env
```

---

## ⚙️ Конфигурация `.env`

```env
BIRDEYE_API_KEY=your_birdeye_api_key_here
RPC_URL=https://api.mainnet-beta.solana.com
```

> Получить Birdeye API key: https://birdeye.so/

---

## 📖 Использование

### Базовый запуск (последние 5000 транзакций)

```bash
npx ts-node src/index.ts --wallet 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU
```

### С указанием дат

```bash
npx ts-node src/index.ts \
  --wallet 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU \
  --from-date 2026-01-01 \
  --to-date 2026-03-28
```

### Только февраль 2026 с Birdeye

```bash
npx ts-node src/index.ts \
  --wallet 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU \
  --from-date 2026-02-01 \
  --to-date 2026-02-28 \
  --birdeye-key YOUR_API_KEY
```

### Полный анализ с AI-экспортом

```bash
npx ts-node src/index.ts \
  --wallet 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU \
  --from-date 2026-01-01 \
  --birdeye-key YOUR_API_KEY \
  --export-json \
  --output ./analysis-results \
  --limit 10000
```

### Собрать и запустить как бинарник

```bash
npm run build
node dist/index.js --wallet 7xKX... --export-json
```

---

## 🏳️ Все флаги CLI

| Флаг | Тип | По умолчанию | Описание |
|------|-----|--------------|----------|
| `--wallet` | string | **required** | Адрес кошелька для анализа |
| `--rpc` | string | mainnet RPC | URL Solana RPC (или `RPC_URL` из `.env`) |
| `--limit` | number | `5000` | Макс. кол-во транзакций |
| `--output` | string | `./output` | Папка для сохранения файлов |
| `--from-date` | YYYY-MM-DD | — | Начало периода (UTC, включительно) |
| `--to-date` | YYYY-MM-DD | — | Конец периода (UTC, включительно) |
| `--birdeye-key` | string | `BIRDEYE_API_KEY` env | Birdeye API ключ |
| `--export-json` | boolean | `false` | Создать `cycles-export.json` для ИИ |

---

## 📂 Структура вывода

```
output/
├── cycles-full.json      # Полные данные всех циклов (с событиями)
├── cycles-export.json    # AI-оптимизированный массив (--export-json)
└── report.md             # Markdown отчёт с таблицами
```

### Формат `cycles-export.json`

Оптимизирован для отправки в Grok / Claude для анализа паттернов:

```json
[
  {
    "cycleId": 1,
    "entryTimestamp": "2026-03-15T14:22:11Z",
    "memecoinMint": "AbC123...",
    "memecoinSymbol": "PEPE",
    "ageAtEntryMinutes": 47,
    "mcAtEntryUsd": 185000,
    "fdvAtEntryUsd": 210000,
    "volume24hAtEntryUsd": 92000,
    "binRangePercentLower": -65.0,
    "binRangePercentUpper": 0.0,
    "holdTimeMinutes": 38,
    "exitPriceChangePercent": 12.4,
    "volumeDropPercentDuringHold": null,
    "pnlSol": 0.0842,
    "pnlPercent": 8.42,
    "exitTriggerHypothesis": "upper_bin_hit"
  }
]
```

### Prompt для ИИ-анализа

После получения `cycles-export.json` можно использовать следующий промпт:

```
Ты — эксперт по Meteora DLMM. Проанализируй данный массив торговых циклов кошелька.
Найди паттерны:
1. Какой диапазон binRange (lower/upper) встречается у прибыльных сделок?
2. Какой возраст токена (ageAtEntryMinutes) предпочитает трейдер?
3. Какие MC/FDV/Volume характерны для успешных входов?
4. Какова типичная стратегия выхода (exitTriggerHypothesis)?
5. Есть ли корреляция между holdTimeMinutes и pnlPercent?

Данные: [вставить cycles-export.json]
```

---

## 🔧 Технологии

- **Node.js 18+** + **TypeScript 5**
- **@solana/web3.js** — RPC и парсинг транзакций
- **Birdeye API** — исторические цены, MC, Volume
- **dayjs** — парсинг и фильтрация дат
- **commander** — CLI
- **p-retry** — устойчивость к RPC ошибкам
- **p-limit** — rate limiting
- **cli-progress** — прогресс-бар
- **chalk** — цветной вывод

---

## 📐 Архитектура

```
src/
├── index.ts      # CLI entry point (commander)
├── types.ts      # Все TypeScript типы
├── rpc.ts        # Solana RPC клиент (fetch signatures + transactions)
├── decoder.ts    # Декодер Meteora инструкций → события
├── cycler.ts     # Группировщик событий → торговые циклы
├── birdeye.ts    # Birdeye API клиент
├── patterns.ts   # Статистический анализ паттернов
├── analyzer.ts   # Главный оркестратор
└── exporter.ts   # JSON + Markdown экспорт
```

---

## 🐛 Troubleshooting

**RPC rate limits** — используй платный RPC (Helius, QuickNode, Triton):
```bash
--rpc https://mainnet.helius-rpc.com/?api-key=YOUR_KEY
```

**Birdeye 429 errors** — нормально, бот автоматически делает retry с паузами.

**Мало циклов найдено** — попробуй увеличить `--limit` или расширить даты.

---

*MeteoraWalletAnalyzer v3.0 — made for Solana DLMM analysts*
