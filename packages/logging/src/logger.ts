export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN = /password|secret|key|token|auth|credential|signature/i;

export interface LogEntry {
  timestamp: string; // ISO 8601
  timestamp_us: number; // UTC microseconds
  level: LogLevel;
  component: string;
  message: string;
  context?: Record<string, unknown>;
  error?: {
    name: string;
    message: string;
    stack?: string;
  };
}

export interface ILogger {
  readonly component: string;
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, error?: unknown, context?: Record<string, unknown>): void;
}

export function sanitizeContext(data: unknown): unknown {
  if (data === null || data === undefined) {
    return data;
  }
  if (typeof data !== 'object') {
    return data;
  }
  if (Array.isArray(data)) {
    return data.map(sanitizeContext);
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeContext(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export class StructuredLogger implements ILogger {
  constructor(
    public readonly component: string,
    private minLevel: LogLevel = 'info',
    private outputFn: (jsonString: string) => void = (str) => console.log(str)
  ) {}

  private shouldLog(level: LogLevel): boolean {
    return LOG_LEVEL_PRIORITY[level] >= LOG_LEVEL_PRIORITY[this.minLevel];
  }

  private write(level: LogLevel, message: string, context?: Record<string, unknown>, err?: unknown): void {
    if (!this.shouldLog(level)) return;

    const now = Date.now();
    const entry: LogEntry = {
      timestamp: new Date(now).toISOString(),
      timestamp_us: now * 1000,
      level,
      component: this.component,
      message,
    };

    if (context) {
      entry.context = sanitizeContext(context) as Record<string, unknown>;
    }

    if (err) {
      if (err instanceof Error) {
        entry.error = {
          name: err.name,
          message: err.message,
          stack: err.stack,
        };
      } else {
        entry.error = {
          name: 'UnknownError',
          message: String(err),
        };
      }
    }

    this.outputFn(JSON.stringify(entry));
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this.write('debug', message, context);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.write('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.write('warn', message, context);
  }

  error(message: string, error?: unknown, context?: Record<string, unknown>): void {
    this.write('error', message, context, error);
  }
}

export function createLogger(
  component: string,
  minLevel: LogLevel = 'info',
  outputFn?: (jsonString: string) => void
): ILogger {
  return new StructuredLogger(component, minLevel, outputFn);
}
