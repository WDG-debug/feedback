import fs from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { ALLOWED_TOPICS, FORM_ID, MAIL_SUBJECT, formatServerTimestamp } from './validation.mjs';

const NOT_SPECIFIED = 'Не указано';

export function sanitizeHeaderValue(value) {
  return String(value).replace(/[\r\n\0]+/g, ' ').trim();
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateRu(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

function formatRating(value) {
  return value === null || value === undefined ? NOT_SPECIFIED : `${value} из 5`;
}

export function buildFeedbackEmail({ feedbackId, receivedAt, data }) {
  const serverTime = formatServerTimestamp(receivedAt);
  const topicLabel = data.topic ? ALLOWED_TOPICS[data.topic] : NOT_SPECIFIED;

  const rows = [
    ['Идентификатор формы', FORM_ID],
    ['Идентификатор отзыва', feedbackId],
    ['Серверное время поступления', serverTime],
    ['Дата поездки', formatDateRu(data.tripDate)],
    ['Время поездки', data.tripTime ?? NOT_SPECIFIED],
    ['Маршрут — Откуда', data.routeFrom ?? NOT_SPECIFIED],
    ['Маршрут — Куда', data.routeTo ?? NOT_SPECIFIED],
    ['Общая оценка поездки', `${data.overallRating} из 5`],
    ['Пунктуальность', formatRating(data.punctualityRating)],
    ['Вежливость водителя', formatRating(data.politenessRating)],
    ['Комфорт поездки', formatRating(data.comfortRating)],
    ['Тема отзыва', topicLabel],
    ['Текст отзыва', data.message ?? NOT_SPECIFIED],
    ['Как обращаться', data.contactName ?? NOT_SPECIFIED],
    ['Запрос обратного звонка', data.callbackRequested ? 'Да' : 'Нет'],
    ...(data.callbackRequested
      ? [['Телефон для обратного звонка', data.phone ?? NOT_SPECIFIED]]
      : []),
    ['Согласие на обработку персональных данных', data.consent ? 'Подтверждено' : 'Нет'],
  ];

  const text = [
    MAIL_SUBJECT,
    '========================================',
    ...rows.map(([label, val]) => `${label}: ${val}`),
    '',
  ].join('\n');

  const htmlRows = rows
    .map(
      ([label, val]) =>
        `<tr><th align="left" valign="top" style="padding:6px 12px 6px 0;color:#4a5568;font-weight:600;white-space:nowrap;">${escapeHtml(label)}</th><td valign="top" style="padding:6px 0;color:#1a202c;white-space:pre-wrap;">${escapeHtml(val)}</td></tr>`,
    )
    .join('');

  const html = [
    '<!doctype html><html lang="ru"><meta charset="utf-8"><body>',
    `<h2 style="font-family:Segoe UI,Arial,sans-serif;color:#1a202c;">${escapeHtml(MAIL_SUBJECT)}</h2>`,
    `<table cellpadding="0" cellspacing="0" border="0" style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.45;border-collapse:collapse;">${htmlRows}</table>`,
    '</body></html>',
  ].join('');

  return {
    subject: sanitizeHeaderValue(MAIL_SUBJECT),
    text,
    html,
  };
}

/**
 * Resolves form destination strictly on the server by form identifier.
 * User input never controls recipient address or mail subject.
 */
const FORM_DESTINATIONS = Object.freeze({
  [FORM_ID]: (env) => ({
    to: sanitizeHeaderValue(env.FEEDBACK_RECIPIENT || 'social-taxi-feedback@example.org'),
    from: sanitizeHeaderValue(env.FEEDBACK_FROM || 'no-reply@example.org'),
    subject: sanitizeHeaderValue(MAIL_SUBJECT),
  }),
});

export function createMailer(options = {}) {
  const env = options.env ?? process.env;
  const outboxDir = options.outboxDir ?? path.resolve(process.cwd(), 'data', 'outbox');

  let transport = options.transport ?? null;
  const hasSmtp = Boolean(env.SMTP_HOST);

  if (!transport && hasSmtp) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: String(env.SMTP_SECURE || 'false').toLowerCase() === 'true',
      auth: env.SMTP_USER
        ? {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS || '',
          }
        : undefined,
    });
  }

  async function sendFeedback({ formId, feedbackId, receivedAt, data }) {
    const resolveDest = FORM_DESTINATIONS[formId];
    if (!resolveDest) {
      const err = new Error('UNKNOWN_FORM_DESTINATION');
      err.code = 'UNKNOWN_FORM_DESTINATION';
      throw err;
    }

    const destination = resolveDest(env);
    const content = buildFeedbackEmail({ feedbackId, receivedAt, data });

    const message = {
      from: destination.from,
      to: destination.to,
      subject: destination.subject,
      text: content.text,
      html: content.html,
    };

    if (transport) {
      const info = await transport.sendMail(message);
      return { queued: true, mode: 'smtp', messageId: info?.messageId ?? feedbackId };
    }

    // Local file outbox fallback for self-contained testing / staging verification
    await fs.mkdir(outboxDir, { recursive: true });
    const filePath = path.join(outboxDir, `${feedbackId}.eml.json`);
    await fs.writeFile(
      filePath,
      JSON.stringify(
        {
          feedbackId,
          queuedAt: receivedAt.toISOString(),
          to: message.to,
          from: message.from,
          subject: message.subject,
          text: message.text,
          html: message.html,
        },
        null,
        2,
      ),
      'utf8',
    );
    return { queued: true, mode: 'outbox', filePath };
  }

  return { sendFeedback };
}
