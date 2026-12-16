import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createCaptchaStore } from './captcha.mjs';
import { createIdempotencyStore } from './idempotency.mjs';
import { createMailer } from './mailer.mjs';
import { getTodayInNovosibirsk, SERVICE_TIME_ZONE, validateFeedbackPayload } from './validation.mjs';

const MAX_BODY_BYTES = 32 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function generateFeedbackId(now = new Date()) {
  const ymd = getTodayInNovosibirsk(now).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `FB-${ymd}-${rand}`;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error('PAYLOAD_TOO_LARGE');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error('INVALID_JSON');
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/**
 * Safe diagnostic logger: records ONLY identifier, timestamp and error/event code.
 * Never logs name, phone, route, or feedback message (per TZ section 6).
 */
function defaultDiagnosticLog(entry) {
  const safe = {
    time: new Date().toISOString(),
    id: entry.id ?? null,
    code: entry.code,
  };
  if (entry.level === 'error') {
    console.error('[feedback]', JSON.stringify(safe));
  } else {
    console.info('[feedback]', JSON.stringify(safe));
  }
}

export function createFeedbackApp(options = {}) {
  const env = options.env ?? process.env;
  const nowFn = options.now ?? (() => new Date());
  const log = options.log ?? defaultDiagnosticLog;
  const exposeDebugCaptcha = options.exposeDebugCaptcha === true;

  const captcha = options.captcha ?? createCaptchaStore(env.CAPTCHA_SECRET);
  const idempotency =
    options.idempotency ??
    createIdempotencyStore({
      filePath:
        options.idempotencyFile === false
          ? null
          : options.idempotencyFile ?? path.resolve(process.cwd(), 'data', 'idempotency.json'),
    });
  const mailer =
    options.mailer ??
    createMailer({
      env,
      outboxDir: options.outboxDir,
      transport: options.transport,
    });

  const distDir = options.distDir ?? path.resolve(process.cwd(), 'dist');

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/api/meta') {
      const now = nowFn();
      return sendJson(res, 200, {
        ok: true,
        formId: 'feedback',
        timeZone: SERVICE_TIME_ZONE,
        today: getTodayInNovosibirsk(now),
      });
    }

    if (req.method === 'GET' && pathname === '/api/captcha') {
      const now = nowFn();
      const issued = captcha.issue(now.getTime());
      const payload = {
        ok: true,
        token: issued.token,
        imageDataUrl: issued.imageDataUrl,
        expiresAt: issued.expiresAt,
      };
      if (exposeDebugCaptcha) {
        payload._debugCode = issued._debugCode;
      }
      return sendJson(res, 200, payload);
    }

    if (req.method === 'POST' && pathname === '/api/feedback') {
      const now = nowFn();
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const code = err?.code === 'PAYLOAD_TOO_LARGE' ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON';
        log({ level: 'error', id: null, code });
        return sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          ok: false,
          code,
          message: 'Некорректные данные запроса.',
        });
      }

      // Check 24-hour idempotency BEFORE consuming CAPTCHA so duplicate clicks / retries return the original result
      const candidateReqId = typeof body?.requestId === 'string' ? body.requestId.trim() : '';
      if (candidateReqId) {
        const existing = idempotency.get(candidateReqId, now.getTime());
        if (existing) {
          log({ level: 'info', id: existing.feedbackId, code: 'DUPLICATE_IGNORED' });
          return sendJson(res, 200, {
            ok: true,
            feedbackId: existing.feedbackId,
            duplicate: true,
          });
        }
        const pending = idempotency.getInFlight(candidateReqId);
        if (pending) {
          try {
            const feedbackId = await pending;
            return sendJson(res, 200, {
              ok: true,
              feedbackId,
              duplicate: true,
            });
          } catch {
            // Fall through if the first attempt failed so the user can retry
          }
        }
      }

      const validated = validateFeedbackPayload(body, { now });
      if (!validated.ok) {
        log({ level: 'info', id: null, code: validated.code });
        return sendJson(res, 400, {
          ok: false,
          code: validated.code,
          errors: validated.errors,
        });
      }

      const captchaCheck = captcha.verify(
        validated.data.captchaToken,
        validated.data.captchaAnswer,
        now.getTime(),
      );
      if (!captchaCheck.ok) {
        log({ level: 'info', id: null, code: `CAPTCHA_${captchaCheck.reason}` });
        return sendJson(res, 400, {
          ok: false,
          code: 'CAPTCHA_INVALID',
          captchaExpired: true,
          errors: {
            captchaAnswer:
              captchaCheck.reason === 'EXPIRED'
                ? 'Срок действия кода истёк. Введите новый код с картинки'
                : 'Неверно введены символы с картинки. Попробуйте ещё раз',
          },
        });
      }

      const feedbackId = generateFeedbackId(now);
      const deliveryPromise = (async () => {
        await mailer.sendFeedback({
          formId: validated.data.formId,
          feedbackId,
          receivedAt: now,
          data: validated.data,
        });
        idempotency.record(validated.data.requestId, feedbackId, now.getTime());
        return feedbackId;
      })();

      idempotency.setInFlight(validated.data.requestId, deliveryPromise);

      try {
        await deliveryPromise;
      } catch (err) {
        const errCode = typeof err?.code === 'string' ? err.code : 'DELIVERY_FAILED';
        log({ level: 'error', id: feedbackId, code: errCode });
        return sendJson(res, 502, {
          ok: false,
          code: 'DELIVERY_FAILED',
          captchaExpired: true,
          message: 'Не удалось подтвердить отправку отзыва. Попробуйте ещё раз',
        });
      }

      log({ level: 'info', id: feedbackId, code: 'FEEDBACK_ACCEPTED' });
      return sendJson(res, 200, {
        ok: true,
        feedbackId,
      });
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
    }

    // Serve built frontend static files when dist exists
    if (req.method === 'GET' || req.method === 'HEAD') {
      const safeRel = path
        .normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname))
        .replace(/^(\.\.(\/|\\|$))+/, '');
      let target = path.join(distDir, safeRel);

      if (!target.startsWith(distDir)) {
        res.writeHead(403);
        return res.end();
      }

      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        target = path.join(distDir, 'index.html');
      }

      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(target).pipe(res);
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      log({ level: 'error', id: null, code: 'UNHANDLED_SERVER_ERROR' });
      if (!res.headersSent) {
        sendJson(res, 500, {
          ok: false,
          code: 'INTERNAL_ERROR',
          message: 'Не удалось подтвердить отправку отзыва. Попробуйте ещё раз',
        });
      }
    });
  });

  return { server, captcha, idempotency, mailer };
}
