export interface Instrument {
  readonly symbol: string; // e.g. 'BTC/USDT'
  readonly baseAsset: string; // e.g. 'BTC'
  readonly quoteAsset: string; // e.g. 'USDT'
  readonly tickSize?: string; // e.g. '0.01'
  readonly stepSize?: string; // e.g. '0.00001'
}

export type StandardTimeframe = '1s' | '5s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
