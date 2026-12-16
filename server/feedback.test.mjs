import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFeedbackApp } from './app.mjs';

async function startTestServer(overrides = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'feedback-test-'));
  const sentMessages = [];
  let shouldFailMail = false;

  const logs = [];
  const fixedNow = overrides.now ?? (() => new Date('2026-12-16T10:00:00Z')); // 17:00 in Asia/Novosibirsk (2026-12-16)

  const transport = {
    async sendMail(msg) {
      if (shouldFailMail) {
        const err = new Error('SMTP connection timeout');
        err.code = 'ETIMEDOUT';
        throw err;
      }
      sentMessages.push(msg);
      return { messageId: `<msg-${sentMessages.length}@test>` };
    },
  };

  const app = createFeedbackApp({
    env: {
      FEEDBACK_RECIPIENT: 'dispatcher@social-taxi.example',
      FEEDBACK_FROM: 'noreply@social-taxi.example',
      CAPTCHA_SECRET: 'unit-test-captcha-secret-0123456789abcdef',
    },
    now: fixedNow,
    exposeDebugCaptcha: true,
    idempotencyFile: path.join(tmpDir, 'idempotency.json'),
    outboxDir: path.join(tmpDir, 'outbox'),
    transport: overrides.useOutbox ? null : transport,
    log: (entry) => logs.push(entry),
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function getCaptcha() {
    const res = await fetch(`${baseUrl}/api/captcha`);
    assert.equal(res.status, 200);
    return res.json();
  }

  async function postFeedback(payload) {
    const res = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  async function close() {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  return {
    baseUrl,
    tmpDir,
    sentMessages,
    logs,
    setFailMail(val) {
      shouldFailMail = val;
    },
    getCaptcha,
    postFeedback,
    close,
  };
}

test('Критерий 1: Отправка минимального отзыва (дата, общая оценка, согласие и CAPTCHA без имени, телефона и комментария)', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  const cap = await ctx.getCaptcha();
  const { status, json } = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_minimal_0001',
    tripDate: '2026-12-16',
    overallRating: 5,
    callbackRequested: false,
    consent: true,
    captchaToken: cap.token,
    captchaAnswer: cap._debugCode,
  });

  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.match(json.feedbackId, /^FB-20261216-[0-9A-F]{8}$/);
  assert.equal(ctx.sentMessages.length, 1);

  const mail = ctx.sentMessages[0];
  assert.equal(mail.to, 'dispatcher@social-taxi.example');
  assert.equal(mail.subject, 'Обратная связь о поездке на социальном такси');
  assert.match(mail.text, /Общая оценка поездки: 5 из 5/);
  assert.match(mail.text, /Время поездки: Не указано/);
  assert.match(mail.text, /Текст отзыва: Не указано/);
  assert.match(mail.text, /Как обращаться: Не указано/);
  assert.match(mail.text, /Запрос обратного звонка: Нет/);
  assert.doesNotMatch(mail.text, /Телефон для обратного звонка:/);
});

test('Критерий 2: Оценки — общая оценка обязательна; значения 0, 6 и дробные отклоняются сервером', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  for (const invalid of [undefined, null, 0, 6, 3.5, '5']) {
    const cap = await ctx.getCaptcha();
    const { status, json } = await ctx.postFeedback({
      formId: 'feedback',
      requestId: `req_rating_${String(invalid).replace('.', '_')}_1234`,
      tripDate: '2026-12-16',
      overallRating: invalid,
      callbackRequested: false,
      consent: true,
      captchaToken: cap.token,
      captchaAnswer: cap._debugCode,
    });
    assert.equal(status, 400);
    assert.equal(json.ok, false);
    assert.ok(json.errors.overallRating);
  }

  // Invalid extra rating (6 or float) also rejected
  const cap = await ctx.getCaptcha();
  const { status, json } = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_extra_bad_0001',
    tripDate: '2026-12-16',
    overallRating: 4,
    punctualityRating: 4.5,
    callbackRequested: false,
    consent: true,
    captchaToken: cap.token,
    captchaAnswer: cap._debugCode,
  });
  assert.equal(status, 400);
  assert.ok(json.errors.punctualityRating);
  assert.equal(ctx.sentMessages.length, 0);
});

test('Критерий 3: Дата поездки — граница суток по часовому поясу Asia/Novosibirsk (+07:00) и несуществующие даты', async (t) => {
  // 2026-12-15 18:30 UTC == 2026-12-16 01:30 in Asia/Novosibirsk!
  const ctx = await startTestServer({
    now: () => new Date('2026-12-15T18:30:00Z'),
  });
  t.after(() => ctx.close());

  // 2026-12-16 is ALREADY today in Novosibirsk -> must be accepted
  const capToday = await ctx.getCaptcha();
  const okToday = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_tz_today_0001',
    tripDate: '2026-12-16',
    overallRating: 4,
    callbackRequested: false,
    consent: true,
    captchaToken: capToday.token,
    captchaAnswer: capToday._debugCode,
  });
  assert.equal(okToday.status, 200);

  // 2026-12-17 is tomorrow in Novosibirsk -> must be rejected
  const capTomorrow = await ctx.getCaptcha();
  const badTomorrow = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_tz_tomorrow_01',
    tripDate: '2026-12-17',
    overallRating: 4,
    callbackRequested: false,
    consent: true,
    captchaToken: capTomorrow.token,
    captchaAnswer: capTomorrow._debugCode,
  });
  assert.equal(badTomorrow.status, 400);
  assert.ok(badTomorrow.json.errors.tripDate);

  // Non-existent calendar date 2026-02-30 -> rejected
  const capFeb30 = await ctx.getCaptcha();
  const badFeb30 = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_tz_feb30_0001',
    tripDate: '2026-02-30',
    overallRating: 4,
    callbackRequested: false,
    consent: true,
    captchaToken: capFeb30.token,
    captchaAnswer: capFeb30._debugCode,
  });
  assert.equal(badFeb30.status, 400);
  assert.ok(badFeb30.json.errors.tripDate);
});

test('Критерий 4: Условные поля — тема «Другое» требует текст; запрос звонка требует телефон; при выключении телефон исключается', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  // Topic "other" with whitespace-only message -> rejected
  const cap1 = await ctx.getCaptcha();
  const badOther = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_cond_other_01',
    tripDate: '2026-12-15',
    overallRating: 3,
    topic: 'other',
    message: '    ',
    callbackRequested: false,
    consent: true,
    captchaToken: cap1.token,
    captchaAnswer: cap1._debugCode,
  });
  assert.equal(badOther.status, 400);
  assert.ok(badOther.json.errors.message);

  // Callback requested without valid phone -> rejected
  const cap2 = await ctx.getCaptcha();
  const badPhone = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_cond_phone_01',
    tripDate: '2026-12-15',
    overallRating: 3,
    callbackRequested: true,
    phone: '+7 (913) 12',
    consent: true,
    captchaToken: cap2.token,
    captchaAnswer: cap2._debugCode,
  });
  assert.equal(badPhone.status, 400);
  assert.ok(badPhone.json.errors.phone);

  // Callback requested with leading 8 -> normalized to +7 (XXX) XXX-XX-XX
  const cap3 = await ctx.getCaptcha();
  const okCallback = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_cond_phone_02',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: true,
    phone: '89131234567',
    consent: true,
    captchaToken: cap3.token,
    captchaAnswer: cap3._debugCode,
  });
  assert.equal(okCallback.status, 200);
  assert.match(ctx.sentMessages[0].text, /Телефон для обратного звонка: \+7 \(913\) 123-45-67/);

  // Callback OFF even if phone is sneakily passed in raw payload -> phone MUST NOT appear in email
  const cap4 = await ctx.getCaptcha();
  const okNoCallback = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_cond_phone_03',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: false,
    phone: '+7 (999) 888-77-66',
    consent: true,
    captchaToken: cap4.token,
    captchaAnswer: cap4._debugCode,
  });
  assert.equal(okNoCallback.status, 200);
  assert.doesNotMatch(ctx.sentMessages[1].text, /999/);
  assert.doesNotMatch(ctx.sentMessages[1].text, /Телефон для обратного звонка/);
});

test('Критерий 5 и Безопасность: Границы ввода, лимиты символов, запрет произвольного получателя и отсутствие ПДн в логах', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  // Attempt to override recipient address -> rejected
  const capForbid = await ctx.getCaptcha();
  const forbid = await ctx.postFeedback({
    formId: 'feedback',
    to: 'attacker@evil.example',
    requestId: 'req_forbid_00001',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: false,
    consent: true,
    captchaToken: capForbid.token,
    captchaAnswer: capForbid._debugCode,
  });
  assert.equal(forbid.status, 400);
  assert.equal(forbid.json.code, 'FORBIDDEN_FIELD');

  // Exceeding route (>250), message (>2000), name (>100)
  const capLimits = await ctx.getCaptcha();
  const over = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_limits_00001',
    tripDate: '2026-12-15',
    routeFrom: 'А'.repeat(251),
    routeTo: 'Б'.repeat(251),
    overallRating: 2,
    message: 'В'.repeat(2001),
    contactName: 'Иван-Петр'.repeat(15),
    callbackRequested: false,
    consent: true,
    captchaToken: capLimits.token,
    captchaAnswer: capLimits._debugCode,
  });
  assert.equal(over.status, 400);
  assert.ok(over.json.errors.routeFrom);
  assert.ok(over.json.errors.routeTo);
  assert.ok(over.json.errors.message);
  assert.ok(over.json.errors.contactName);

  // Verify logs contain NO PII
  const serializedLogs = JSON.stringify(ctx.logs);
  assert.doesNotMatch(serializedLogs, /Иван/);
  assert.doesNotMatch(serializedLogs, /attacker/);
});

test('Критерий 6: Без согласия или с ошибочной CAPTCHA сервер отклоняет запрос', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  const cap1 = await ctx.getCaptcha();
  const noConsent = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_noconsent_01',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: false,
    consent: false,
    captchaToken: cap1.token,
    captchaAnswer: cap1._debugCode,
  });
  assert.equal(noConsent.status, 400);
  assert.ok(noConsent.json.errors.consent);

  const cap2 = await ctx.getCaptcha();
  const badCaptcha = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_badcaptcha_1',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: false,
    consent: true,
    captchaToken: cap2.token,
    captchaAnswer: '00000',
  });
  assert.equal(badCaptcha.status, 400);
  assert.equal(badCaptcha.json.code, 'CAPTCHA_INVALID');
  assert.equal(ctx.sentMessages.length, 0);
});

test('Критерий 7: Успешная доставка, кириллица и экранирование HTML в письме', async (t) => {
  const ctx = await startTestServer({ useOutbox: true });
  t.after(() => ctx.close());

  const cap = await ctx.getCaptcha();
  const { status, json } = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_full_cyr_0001',
    tripDate: '2026-12-14',
    tripTime: '09:35',
    routeFrom: 'ул. Ленина, 12',
    routeTo: 'Городская поликлиника № 1',
    overallRating: 5,
    punctualityRating: 5,
    politenessRating: 5,
    comfortRating: 4,
    topic: 'gratitude',
    message: 'Большое спасибо водителю! <script>alert(1)</script>',
    contactName: "Мария-Анна О'Коннор",
    callbackRequested: true,
    phone: '+7 (383) 222-33-44',
    consent: true,
    captchaToken: cap.token,
    captchaAnswer: cap._debugCode,
  });

  assert.equal(status, 200);
  assert.equal(json.ok, true);

  const outboxFile = path.join(ctx.tmpDir, 'outbox', `${json.feedbackId}.eml.json`);
  const saved = JSON.parse(await fs.readFile(outboxFile, 'utf8'));
  assert.equal(saved.subject, 'Обратная связь о поездке на социальном такси');
  assert.match(saved.text, /Городская поликлиника № 1/);
  assert.match(saved.text, /Тема отзыва: Благодарность/);
  assert.match(saved.text, /Мария-Анна О'Коннор/);
  // HTML must escape script tags
  assert.doesNotMatch(saved.html, /<script>/);
  assert.match(saved.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('Критерий 8: Сбой отправки (ошибка почтового сервиса) — ложное подтверждение отсутствует', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  ctx.setFailMail(true);
  const cap = await ctx.getCaptcha();
  const failed = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_smtp_fail_01',
    tripDate: '2026-12-15',
    overallRating: 4,
    callbackRequested: false,
    consent: true,
    captchaToken: cap.token,
    captchaAnswer: cap._debugCode,
  });

  assert.equal(failed.status, 502);
  assert.equal(failed.json.ok, false);
  assert.equal(failed.json.message, 'Не удалось подтвердить отправку отзыва. Попробуйте ещё раз');

  // After recovery, retry with same requestId and fresh CAPTCHA succeeds
  ctx.setFailMail(false);
  const capRetry = await ctx.getCaptcha();
  const retried = await ctx.postFeedback({
    formId: 'feedback',
    requestId: 'req_smtp_fail_01',
    tripDate: '2026-12-15',
    overallRating: 4,
    callbackRequested: false,
    consent: true,
    captchaToken: capRetry.token,
    captchaAnswer: capRetry._debugCode,
  });
  assert.equal(retried.status, 200);
  assert.equal(retried.json.ok, true);
  assert.equal(ctx.sentMessages.length, 1);
});

test('Критерий 9: Защита от повторов — повтор запроса с тем же requestId в течение 24 часов не создаёт второе письмо', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  const cap = await ctx.getCaptcha();
  const payload = {
    formId: 'feedback',
    requestId: 'req_dedup_24h_001',
    tripDate: '2026-12-15',
    overallRating: 5,
    callbackRequested: false,
    consent: true,
    captchaToken: cap.token,
    captchaAnswer: cap._debugCode,
  };

  const first = await ctx.postFeedback(payload);
  assert.equal(first.status, 200);
  assert.equal(ctx.sentMessages.length, 1);

  // Second request with identical requestId (even with already-used captchaToken) returns same feedbackId & sends 0 extra emails
  const second = await ctx.postFeedback(payload);
  assert.equal(second.status, 200);
  assert.equal(second.json.feedbackId, first.json.feedbackId);
  assert.equal(second.json.duplicate, true);
  assert.equal(ctx.sentMessages.length, 1);
});
