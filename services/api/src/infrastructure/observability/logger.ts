import pino, { type LoggerOptions } from 'pino';
import { env } from '../../config/env';

const options: LoggerOptions = {
  level: env.LOG_LEVEL,
  // Credentials in either direction (Section 34): set-cookie carries refresh
  // tokens, and a redirect's location can carry a one-time sign-in code.
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'res.headers["set-cookie"]',
    'res.headers.location',
  ],
};

if (env.NODE_ENV === 'development') {
  options.transport = { target: 'pino-pretty', options: { colorize: true } };
}

export const logger = pino(options);
