import { z } from 'zod';

export const ConfigSchema = z.object({
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  databaseUrl: z.string().optional(),
  defaultInstrument: z.string().default('BTC/USDT'),
  defaultTimeframe: z.string().default('1m'),
  mockRandomSeed: z.coerce.number().int().default(42),
  mockBasePrice: z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/).default('50000.00'),
  mockAnnualVolatility: z.coerce.number().positive().default(0.60),
});

export type Config = z.infer<typeof ConfigSchema>;

/**
 * Loads and validates configuration from process.env and optional overrides.
 * Guarantees zero sensitive credentials.
 */
export function loadConfig(overrides?: Record<string, unknown>): Config {
  const envSource = {
    nodeEnv: overrides?.nodeEnv ?? process.env.NODE_ENV,
    logLevel: overrides?.logLevel ?? process.env.LOG_LEVEL,
    databaseUrl: overrides?.databaseUrl ?? process.env.DATABASE_URL,
    defaultInstrument: overrides?.defaultInstrument ?? process.env.DEFAULT_INSTRUMENT,
    defaultTimeframe: overrides?.defaultTimeframe ?? process.env.DEFAULT_TIMEFRAME,
    mockRandomSeed: overrides?.mockRandomSeed ?? process.env.MOCK_RANDOM_SEED,
    mockBasePrice: overrides?.mockBasePrice ?? process.env.MOCK_BASE_PRICE,
    mockAnnualVolatility: overrides?.mockAnnualVolatility ?? process.env.MOCK_ANNUAL_VOLATILITY,
  };

  return ConfigSchema.parse(envSource);
}
