import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '@quantforge/event-schema';
import {
  IMarketState,
  IMarketStateStore,
  MarketStateMode,
  MarketStateSnapshot,
  CandleFinalizeResult,
} from '../types.js';
import { MarketState, MarketStateOptions } from './MarketState.js';

export class MarketStateStore implements IMarketStateStore {
  private states: Map<string, MarketState> = new Map();

  constructor(private readonly defaultOptions?: MarketStateOptions) {}

  private makeKey(provider: string, instrument: string): string {
    return `${provider}:${instrument}`;
  }

  getOrCreateState(
    provider: string,
    instrument: string,
    mode: MarketStateMode = 'TRADE_AGGREGATION_MODE'
  ): IMarketState {
    const key = this.makeKey(provider, instrument);
    let state = this.states.get(key);

    if (!state) {
      state = new MarketState(provider, instrument, {
        ...this.defaultOptions,
        mode,
      });
      this.states.set(key, state);
    } else if (state.mode !== mode) {
      throw new Error(
        `MarketStateStore: cannot change mode of existing state [${key}] from ${state.mode} to ${mode}`
      );
    }

    return state;
  }

  getState(provider: string, instrument: string): IMarketState | undefined {
    return this.states.get(this.makeKey(provider, instrument));
  }

  ingestTrade(trade: CanonicalTradeEvent): CandleFinalizeResult[] {
    const state = this.getOrCreateState(trade.provider, trade.instrument, 'TRADE_AGGREGATION_MODE');
    return state.applyTrade(trade);
  }

  ingestCandle(candle: CanonicalCandleEvent): void {
    const state = this.getOrCreateState(candle.provider, candle.instrument, 'DIRECT_CANDLE_MODE');
    state.applyCandle(candle);
  }

  takeSnapshot(provider: string, instrument: string): MarketStateSnapshot {
    const state = this.getState(provider, instrument);
    if (!state) {
      throw new Error(
        `MarketStateStore: cannot take snapshot for non-existent state [${provider}:${instrument}]`
      );
    }
    return state.getSnapshot();
  }

  restoreSnapshot(snapshot: MarketStateSnapshot): void {
    const state = this.getOrCreateState(snapshot.provider, snapshot.instrument, snapshot.mode);
    state.restoreSnapshot(snapshot);
  }

  resetAll(): void {
    for (const state of this.states.values()) {
      state.reset();
    }
    this.states.clear();
  }

  getAllStates(): IMarketState[] {
    return Array.from(this.states.values());
  }
}
