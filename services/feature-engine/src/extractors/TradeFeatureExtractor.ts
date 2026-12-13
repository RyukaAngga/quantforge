import { CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';
import { ScaleAwareDecimalMath } from '@quantforge/market-state';
import { TradeFeatures } from '../types.js';

export class TradeFeatureExtractor {
  /**
   * Extracts trade-level features for a given finalized candle.
   *
   * @param candle Finalized CanonicalCandleEvent containing canonical base volume, quote volume, close price, and timestamps
   * @param candidateTrades Optional pool of recent trades to match against [candle.start_time, candle.end_time)
   */
  extract(candle: CanonicalCandleEvent, candidateTrades?: CanonicalTradeEvent[]): TradeFeatures {
    const vBase = Number.parseFloat(candle.volume);
    const vQuote = Number.parseFloat(candle.quote_volume);
    const pClose = Number.parseFloat(candle.close);

    // If no candidate trades provided, fallback to candle-level metrics where available
    if (!candidateTrades || candidateTrades.length === 0) {
      const tradeCount = candle.trade_count > 0 ? candle.trade_count : null;
      const vwap = vBase > 0 && !Number.isNaN(vQuote) ? vQuote / vBase : null;
      const vwapDeviation = vwap !== null && vwap > 0 ? (pClose - vwap) / vwap : null;
      const avgTradeSize = tradeCount !== null && tradeCount > 0 && vBase > 0 ? vBase / tradeCount : null;

      // Phase 5.3 / PREREG-002: derive buy_volume_ratio & volume_imbalance from optional kline taker_buy_base_volume
      let buyVolumeRatio: number | null = null;
      let volumeImbalance: number | null = null;
      let isConsistent = true;
      if (candle.taker_buy_base_volume !== undefined) {
        const takerBuyBase = Number.parseFloat(candle.taker_buy_base_volume);
        if (!Number.isFinite(takerBuyBase) || takerBuyBase < 0) {
          isConsistent = false;
        } else if (vBase > 0) {
          if (takerBuyBase > vBase * (1 + 1e-9)) {
            isConsistent = false;
          } else {
            const clampedRatio = Math.max(0.0, Math.min(1.0, takerBuyBase / vBase));
            buyVolumeRatio = clampedRatio;
            volumeImbalance = Math.max(-1.0, Math.min(1.0, (2 * takerBuyBase - vBase) / vBase));
          }
        }
        // When vBase === 0: leave buyVolumeRatio & volumeImbalance as null -> rejected as INVALID_FEATURES in candle-flow-v1.0.0
      }

      return {
        trade_count: tradeCount,
        buy_volume_ratio: buyVolumeRatio,
        volume_imbalance: volumeImbalance,
        average_trade_size: avgTradeSize,
        vwap,
        vwap_deviation: vwapDeviation,
        is_volume_consistent: isConsistent,
      };
    }

    // Filter trades strictly belonging to candle interval [start_time, end_time)
    const matchingTrades = candidateTrades.filter(
      (t) =>
        t.timestamps.event_time >= candle.start_time &&
        t.timestamps.event_time < candle.end_time
    );

    const tradeCount = matchingTrades.length > 0 ? matchingTrades.length : (candle.trade_count > 0 ? candle.trade_count : 0);

    // Accumulate exact buy and sell quantities using exact ScaleAwareDecimal
    let buyDec = ScaleAwareDecimalMath.zero();
    let sellDec = ScaleAwareDecimalMath.zero();

    for (const trade of matchingTrades) {
      const qtyDec = ScaleAwareDecimalMath.parse(trade.quantity);
      if (trade.side === 'BUY') {
        buyDec = ScaleAwareDecimalMath.add(buyDec, qtyDec);
      } else if (trade.side === 'SELL') {
        sellDec = ScaleAwareDecimalMath.add(sellDec, qtyDec);
      }
      // 'UNKNOWN' trades contribute to base volume but not to buy/sell volume
    }

    const buyVolume = Number.parseFloat(ScaleAwareDecimalMath.format(buyDec));
    const sellVolume = Number.parseFloat(ScaleAwareDecimalMath.format(sellDec));

    // Volume consistency check:
    // Because UNKNOWN-side trades contribute to base volume only, the invariant is:
    // V_buy + V_sell <= V_base
    // After float64 conversion, tolerance delta = 1e-9 accounts for float64 precision:
    let isConsistent = true;
    if (vBase > 0) {
      const combined = buyVolume + sellVolume;
      const maxAllowed = vBase * (1 + 1e-9);
      if (combined > maxAllowed) {
        isConsistent = false;
      }
    }

    // 1. Buy Volume Ratio = V_buy / V_base
    let buyVolumeRatio: number | null = null;
    if (vBase > 0 && isConsistent) {
      buyVolumeRatio = buyVolume / vBase;
    }

    // 2. Order Flow Imbalance = (V_buy - V_sell) / V_base in [-1.0, +1.0]
    let volumeImbalance: number | null = null;
    if (vBase > 0 && isConsistent) {
      const rawImbalance = (buyVolume - sellVolume) / vBase;
      volumeImbalance = Math.max(-1.0, Math.min(1.0, rawImbalance));
    }

    // 3. Average Trade Size = V_base / N_trades
    let avgTradeSize: number | null = null;
    if (tradeCount > 0 && vBase > 0) {
      avgTradeSize = vBase / tradeCount;
    }

    // 4. VWAP = V_quote / V_base
    let vwap: number | null = null;
    if (vBase > 0 && !Number.isNaN(vQuote)) {
      vwap = vQuote / vBase;
    }

    // 5. VWAP Deviation = (close - VWAP) / VWAP
    let vwapDeviation: number | null = null;
    if (vwap !== null && vwap > 0) {
      vwapDeviation = (pClose - vwap) / vwap;
    }

    return {
      trade_count: tradeCount > 0 ? tradeCount : null,
      buy_volume_ratio: buyVolumeRatio,
      volume_imbalance: volumeImbalance,
      average_trade_size: avgTradeSize,
      vwap,
      vwap_deviation: vwapDeviation,
      is_volume_consistent: isConsistent,
    };
  }
}
