export const SERVICE_TIME_ZONE = 'Asia/Novosibirsk';
export const FORM_ID = 'feedback';
export const MAIL_SUBJECT = 'Обратная связь о поездке на социальном такси';

export const ALLOWED_TOPICS = Object.freeze({
  gratitude: 'Благодарность',
  remark: 'Замечание',
  suggestion: 'Предложение',
  other: 'Другое',
});

export const LIMITS = Object.freeze({
  routeMax: 250,
  messageMax: 2000,
  nameMax: 100,
  idempotencyKeyMax: 128,
});

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const NAME_RE = /^[\p{Script=Cyrillic}\p{Script=Latin} '-]+$/u;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function getTodayInNovosibirsk(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SERVICE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
}

export function formatServerTimestamp(now = new Date()) {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: SERVICE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}:${get('second')} (${SERVICE_TIME_ZONE})`;
}

export function isValidCalendarDate(isoDate) {
  const match = DATE_RE.exec(isoDate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return false;

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  }
  if (digits.length !== 11 || !digits.startsWith('7')) {
    return null;
  }
  return `+7 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
}

function cleanString(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  return value.trim();
}

function validateRequiredRating(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    return null;
  }
  return value;
}

function validateOptionalRating(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    return undefined; // signals invalid
  }
  return value;
}

/**
 * Validates and normalizes incoming feedback payload.
 * Never returns or logs raw PII in error diagnostics.
 */
export function validateFeedbackPayload(body, options = {}) {
  const now = options.now ?? new Date();
  const errors = {};

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'INVALID_BODY', errors: { form: 'Некорректный формат запроса' } };
  }

  // Reject any attempt to specify custom mail recipient or mail subject
  if ('to' in body || 'recipient' in body || 'email' in body || 'mailSubject' in body || 'bcc' in body || 'cc' in body) {
    return { ok: false, code: 'FORBIDDEN_FIELD', errors: { form: 'Недопустимые поля запроса' } };
  }

  if (body.formId !== FORM_ID) {
    return { ok: false, code: 'UNKNOWN_FORM', errors: { form: 'Неизвестный идентификатор формы' } };
  }

  // Idempotency key
  const requestId = cleanString(body.requestId);
  if (!requestId || !IDEMPOTENCY_RE.test(requestId)) {
    errors.requestId = 'Некорректный идентификатор запроса';
  }

  // 1. Дата поездки (обязательно)
  const tripDate = cleanString(body.tripDate);
  if (tripDate === null || tripDate.length === 0) {
    errors.tripDate = 'Укажите дату поездки';
  } else if (!isValidCalendarDate(tripDate)) {
    errors.tripDate = 'Укажите существующую дату поездки';
  } else {
    const today = getTodayInNovosibirsk(now);
    if (tripDate > today || tripDate < '2000-01-01') {
      errors.tripDate = 'Дата поездки не может быть позже сегодняшнего дня';
    }
  }

  // 2. Время поездки (необязательно, ЧЧ:ММ)
  const tripTime = cleanString(body.tripTime);
  if (tripTime === null) {
    errors.tripTime = 'Укажите время в формате ЧЧ:ММ';
  } else if (tripTime.length > 0 && !TIME_RE.test(tripTime)) {
    errors.tripTime = 'Укажите время в формате ЧЧ:ММ';
  }

  // 3. Маршрут: Откуда и Куда (до 250 символов каждое)
  const routeFrom = cleanString(body.routeFrom);
  if (routeFrom === null) {
    errors.routeFrom = 'Некорректное значение поля «Откуда»';
  } else if (routeFrom.length > LIMITS.routeMax) {
    errors.routeFrom = `Поле «Откуда» не должно превышать ${LIMITS.routeMax} символов`;
  }

  const routeTo = cleanString(body.routeTo);
  if (routeTo === null) {
    errors.routeTo = 'Некорректное значение поля «Куда»';
  } else if (routeTo.length > LIMITS.routeMax) {
    errors.routeTo = `Поле «Куда» не должно превышать ${LIMITS.routeMax} символов`;
  }

  // 4. Общая оценка поездки (обязательно, целое 1..5)
  const overallRating = validateRequiredRating(body.overallRating);
  if (overallRating === null) {
    errors.overallRating = 'Оцените поездку';
  }

  // 5. Дополнительные оценки (необязательно, целые 1..5)
  const punctualityRating = validateOptionalRating(body.punctualityRating);
  if (punctualityRating === undefined) {
    errors.punctualityRating = 'Оценка должна быть целым числом от 1 до 5';
  }

  const politenessRating = validateOptionalRating(body.politenessRating);
  if (politenessRating === undefined) {
    errors.politenessRating = 'Оценка должна быть целым числом от 1 до 5';
  }

  const comfortRating = validateOptionalRating(body.comfortRating);
  if (comfortRating === undefined) {
    errors.comfortRating = 'Оценка должна быть целым числом от 1 до 5';
  }

  // 6. Тема отзыва (необязательно, один из допустимых вариантов)
  const topicRaw = cleanString(body.topic);
  let topic = '';
  if (topicRaw === null) {
    errors.topic = 'Выберите допустимую тему отзыва';
  } else if (topicRaw.length > 0) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_TOPICS, topicRaw)) {
      errors.topic = 'Выберите допустимую тему отзыва';
    } else {
      topic = topicRaw;
    }
  }

  // 7. Ваш отзыв (до 2000 символов; обязательно при теме «Другое»)
  const message = cleanString(body.message);
  if (message === null) {
    errors.message = 'Некорректный текст отзыва';
  } else if (message.length > LIMITS.messageMax) {
    errors.message = `Текст отзыва не должен превышать ${LIMITS.messageMax} символов`;
  } else if (topic === 'other' && message.length === 0) {
    errors.message = 'Опишите обращение для темы «Другое»';
  }

  // 8. Как к вам обращаться (до 100 символов; пробелы, дефис, апостроф, кириллица и латиница)
  const contactName = cleanString(body.contactName);
  if (contactName === null) {
    errors.contactName = 'Некорректное значение имени';
  } else if (contactName.length > LIMITS.nameMax) {
    errors.contactName = `Имя не должно превышать ${LIMITS.nameMax} символов`;
  } else if (contactName.length > 0 && !NAME_RE.test(contactName)) {
    errors.contactName = 'Допустимы буквы кириллицы и латиницы, пробел, дефис и апостроф';
  }

  // 9. Прошу связаться со мной (переключатель)
  if (typeof body.callbackRequested !== 'boolean') {
    errors.callbackRequested = 'Некорректный признак обратного звонка';
  }
  const callbackRequested = body.callbackRequested === true;

  // 10. Телефон (обязателен при запросе звонка; при выключенном запросе исключается)
  let phone = null;
  if (callbackRequested) {
    const rawPhone = cleanString(body.phone);
    if (!rawPhone) {
      errors.phone = 'Укажите телефон для обратного звонка';
    } else {
      const formatted = normalizePhone(rawPhone);
      if (!formatted) {
        errors.phone = 'Укажите телефон для обратного звонка';
      } else {
        phone = formatted;
      }
    }
  }

  // 11. Согласие (обязательно true)
  if (body.consent !== true) {
    errors.consent = 'Необходимо подтвердить согласие на обработку персональных данных';
  }

  // 12. CAPTCHA (проверяется отдельно сервисом CAPTCHA, но наличие полей проверяем здесь)
  const captchaToken = cleanString(body.captchaToken);
  const captchaAnswer = cleanString(body.captchaAnswer);
  if (!captchaToken || !captchaAnswer) {
    errors.captchaAnswer = 'Введите символы с картинки';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, code: 'VALIDATION_ERROR', errors };
  }

  return {
    ok: true,
    data: {
      formId: FORM_ID,
      requestId,
      tripDate,
      tripTime: tripTime || null,
      routeFrom: routeFrom || null,
      routeTo: routeTo || null,
      overallRating,
      punctualityRating: punctualityRating ?? null,
      politenessRating: politenessRating ?? null,
      comfortRating: comfortRating ?? null,
      topic: topic || null,
      message: message || null,
      contactName: contactName || null,
      callbackRequested,
      phone: callbackRequested ? phone : null,
      consent: true,
      captchaToken,
      captchaAnswer,
    },
  };
}
