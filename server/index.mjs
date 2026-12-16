import fs from 'node:fs';
import path from 'node:path';
import { createFeedbackApp } from './app.mjs';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';

const { server } = createFeedbackApp();

server.listen(port, host, () => {
  console.info(`[feedback] server listening on http://${host}:${port}`);
});
