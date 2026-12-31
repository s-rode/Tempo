import { afterAll, beforeAll, expect, test } from 'bun:test';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import {
  CLIENT_SECRET_HEADER,
  rejectForeignOrigins,
  requireClientSecret,
  tempoCors,
} from './localAccess';

let server: Server;
let url = '';
const listen = (secret: string | undefined) => {
  const app = express();
  app.use(rejectForeignOrigins, tempoCors);
  app.use('/trpc', requireClientSecret(secret));
  app.all('/trpc/login', (_req, res) => void res.json({ token: 'private' }));
  return new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
};
const address = (target: Server) =>
  `http://127.0.0.1:${(target.address() as AddressInfo).port}/trpc/login`;

beforeAll(async () => {
  server = await listen('launch-secret');
  url = address(server);
});
afterAll(() => void server.close());

const call = (headers: Record<string, string>, method = 'POST') => fetch(url, { method, headers });

test('the Tempo window reaches the API with its launch secret', async () => {
  for (const origin of ['null', 'file://', 'http://127.0.0.1:5173', 'http://localhost:5173']) {
    const response = await call({ origin, [CLIENT_SECRET_HEADER]: 'launch-secret' });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
  }
});

test('the window preflight may carry the secret header', async () => {
  const response = await call(
    {
      origin: 'null',
      'access-control-request-method': 'POST',
      'access-control-request-headers': CLIENT_SECRET_HEADER,
    },
    'OPTIONS'
  );
  expect(response.status).toBe(204);
  expect(response.headers.get('access-control-allow-headers')).toContain(CLIENT_SECRET_HEADER);
});

test('a website is refused even when it knows the secret', async () => {
  for (const origin of ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://localhost.evil.example']) {
    for (const method of ['GET', 'POST', 'OPTIONS']) {
      const response = await call({ origin, [CLIENT_SECRET_HEADER]: 'launch-secret' }, method);
      expect(response.status).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
  }
});

test('an opaque or absent origin is refused without the right secret', async () => {
  expect((await call({ origin: 'null' })).status).toBe(403);
  expect((await call({})).status).toBe(403);
  expect((await call({ origin: 'null', [CLIENT_SECRET_HEADER]: 'guess' })).status).toBe(403);
});

test('a server started without a secret refuses everything', async () => {
  const unconfigured = await listen(undefined);
  try {
    const response = await fetch(address(unconfigured), { headers: { [CLIENT_SECRET_HEADER]: '' } });
    expect(response.status).toBe(403);
  } finally {
    unconfigured.close();
  }
});
