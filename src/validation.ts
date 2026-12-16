import { FIELD_LIMITS, SERVICE_TIME_ZONE } from './types';
import type { FeedbackFormValues, FieldName, FormErrors } from './types';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const NAME_RE = /^[\p{Script=Cyrillic}\p{Script=Latin} '-]+$/u;

export function getTodayInNovosibirsk(now: Date = new Date()): string {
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

export function isValidCalendarDate(isoDate: string): boolean {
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

/**
 * Formats user phone input into +7 (XXX) XXX-XX-XX.
 * Converts leading 8 into country code 7 per TZ section 4.
 */
export function formatPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return '';

  if (digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  } else if (!digits.startsWith('7')) {
    digits = '7' + digits;
  }

  digits = digits.slice(0, 11);
  const rest = digits.slice(1);

  if (rest.length === 0) return '+7 ';
  if (rest.length <= 3) return `+7 (${rest}`;
  if (rest.length <= 6) return `+7 (${rest.slice(0, 3)}) ${rest.slice(3)}`;
  if (rest.length <= 8) {
    return `+7 (${rest.slice(0, 3)}) ${rest.slice(3, 6)}-${rest.slice(6)}`;
  }
  return `+7 (${rest.slice(0, 3)}) ${rest.slice(3, 6)}-${rest.slice(6, 8)}-${rest.slice(8, 10)}`;
}

export function isCompletePhone(value: string): boolean {
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  }
  return digits.length === 11 && digits.startsWith('7');
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
}

/**
 * Field order matches section 4 of the TZ so first-error focus is always top-to-bottom.
 */
export const FIELD_ORDER: ReadonlyArray<FieldName> = [
  'tripDate',
  'tripTime',
  'routeFrom',
  'routeTo',
  'overallRating',
  'punctualityRating',
  'politenessRating',
  'comfortRating',
  'topic',
  'message',
  'contactName',
  'callbackRequested',
  'phone',
  'consent',
  'captchaAnswer',
];

export function validateForm(values: FeedbackFormValues, todayIso: string): FormErrors {
  const errors: FormErrors = {};

  const tripDate = values.tripDate.trim();
  if (!tripDate) {
    errors.tripDate = 'Укажите дату поездки';
  } else if (!isValidCalendarDate(tripDate)) {
    errors.tripDate = 'Укажите существующую дату поездки';
  } else if (tripDate > todayIso || tripDate < '2000-01-01') {
    errors.tripDate = 'Дата поездки не может быть позже сегодняшнего дня';
  }

  const tripTime = values.tripTime.trim();
  if (tripTime && !TIME_RE.test(tripTime)) {
    errors.tripTime = 'Укажите время в формате ЧЧ:ММ';
  }

  const routeFrom = values.routeFrom.trim();
  if (routeFrom.length > FIELD_LIMITS.routeMax) {
    errors.routeFrom = `Не более ${FIELD_LIMITS.routeMax} символов`;
  }

  const routeTo = values.routeTo.trim();
  if (routeTo.length > FIELD_LIMITS.routeMax) {
    errors.routeTo = `Не более ${FIELD_LIMITS.routeMax} символов`;
  }

  if (values.overallRating === null) {
    errors.overallRating = 'Оцените поездку';
  }

  const message = values.message.trim();
  if (message.length > FIELD_LIMITS.messageMax) {
    errors.message = `Не более ${FIELD_LIMITS.messageMax} символов`;
  } else if (values.topic === 'other' && message.length === 0) {
    errors.message = 'Пожалуйста, опишите ваш отзыв для темы «Другое»';
  }

  const contactName = values.contactName.trim();
  if (contactName.length > FIELD_LIMITS.nameMax) {
    errors.contactName = `Не более ${FIELD_LIMITS.nameMax} символов`;
  } else if (contactName.length > 0 && !NAME_RE.test(contactName)) {
    errors.contactName = 'Допустимы буквы кириллицы и латиницы, пробел, дефис и апостроф';
  }

  if (values.callbackRequested) {
    if (!isCompletePhone(values.phone.trim())) {
      errors.phone = 'Укажите телефон для обратного звонка';
    }
  }

  if (!values.consent) {
    errors.consent = 'Необходимо подтвердить согласие на обработку персональных данных';
  }

  if (!values.captchaAnswer.trim()) {
    errors.captchaAnswer = 'Введите символы с картинки';
  }

  return errors;
}
