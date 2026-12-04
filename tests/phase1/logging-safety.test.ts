import { describe, it, expect } from 'vitest';
import { createLogger, LogEntry } from '../../packages/logging/src/index.js';

describe('Structured Logger & Security Sanitization', () => {
  it('formats log entries as valid structured JSON with microsecond timestamp', () => {
    let captured = '';
    const logger = createLogger('TestComponent', 'info', (msg) => {
      captured = msg;
    });

    logger.info('System initialized', { instrument: 'BTC/USDT', count: 100 });

    expect(captured).toBeTruthy();
    const parsed = JSON.parse(captured) as LogEntry;

    expect(parsed.level).toBe('info');
    expect(parsed.component).toBe('TestComponent');
    expect(parsed.message).toBe('System initialized');
    expect(parsed.context?.instrument).toBe('BTC/USDT');
    expect(parsed.context?.count).toBe(100);
    expect(parsed.timestamp_us).toBeGreaterThan(0);
    expect(parsed.timestamp).toBeTruthy();
  });

  it('strictly redacts sensitive keys such as passwords, api keys, and private tokens', () => {
    let captured = '';
    const logger = createLogger('SecurityTest', 'info', (msg) => {
      captured = msg;
    });

    logger.info('Attempting connection with credentials', {
      user: 'alice',
      password: 'super-secret-password-123',
      apiKey: 'binance-secret-api-key',
      auth_token: 'jwt.token.here',
      privateKey: '0x123456789abcdef',
      safeParam: 'public_data',
    });

    const parsed = JSON.parse(captured) as LogEntry;
    expect(parsed.context?.user).toBe('alice');
    expect(parsed.context?.safeParam).toBe('public_data');

    // Secrets MUST be redacted
    expect(parsed.context?.password).toBe('[REDACTED]');
    expect(parsed.context?.apiKey).toBe('[REDACTED]');
    expect(parsed.context?.auth_token).toBe('[REDACTED]');
    expect(parsed.context?.privateKey).toBe('[REDACTED]');

    // Raw captured string must NOT contain any plaintext secret
    expect(captured).not.toContain('super-secret-password-123');
    expect(captured).not.toContain('binance-secret-api-key');
    expect(captured).not.toContain('jwt.token.here');
  });
});
