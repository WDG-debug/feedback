import type { FeedbackFormValues, FormErrors } from './types';

export interface CaptchaChallenge {
  token: string;
  imageDataUrl: string;
  expiresAt: number;
}

export interface MetaResponse {
  ok: boolean;
  formId: string;
  timeZone: string;
  today: string;
}

export type SubmitResult =
  | { ok: true; feedbackId: string }
  | {
      ok: false;
      kind: 'validation';
      errors: FormErrors;
      captchaExpired?: boolean;
    }
  | {
      ok: false;
      kind: 'network';
      message: string;
      captchaExpired?: boolean;
    };

const REQUEST_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(input: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchServerMeta(): Promise<MetaResponse | null> {
  try {
    const res = await fetchWithTimeout('/api/meta', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MetaResponse;
    return data.ok ? data : null;
  } catch {
    return null;
  }
}

export async function fetchCaptcha(): Promise<CaptchaChallenge> {
  const res = await fetchWithTimeout('/api/captcha', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('CAPTCHA_LOAD_FAILED');
  }
  const data = (await res.json()) as {
    ok: boolean;
    token: string;
    imageDataUrl: string;
    expiresAt: number;
  };
  if (!data.ok || !data.token || !data.imageDataUrl) {
    throw new Error('CAPTCHA_LOAD_FAILED');
  }
  return {
    token: data.token,
    imageDataUrl: data.imageDataUrl,
    expiresAt: data.expiresAt,
  };
}

export async function submitFeedback(params: {
  requestId: string;
  captchaToken: string;
  values: FeedbackFormValues;
}): Promise<SubmitResult> {
  const { requestId, captchaToken, values } = params;

  // Per TZ section 4 & 5.2: trim text values; exclude phone entirely when callbackRequested is false
  const payload: Record<string, unknown> = {
    formId: 'feedback',
    requestId,
    tripDate: values.tripDate.trim(),
    tripTime: values.tripTime.trim(),
    routeFrom: values.routeFrom.trim(),
    routeTo: values.routeTo.trim(),
    overallRating: values.overallRating,
    punctualityRating: values.punctualityRating,
    politenessRating: values.politenessRating,
    comfortRating: values.comfortRating,
    topic: values.topic,
    message: values.message.trim(),
    contactName: values.contactName.trim(),
    callbackRequested: values.callbackRequested,
    consent: values.consent,
    captchaToken,
    captchaAnswer: values.captchaAnswer.trim(),
  };

  if (values.callbackRequested) {
    payload.phone = values.phone.trim();
  }

  let res: Response;
  try {
    res = await fetchWithTimeout('/api/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      kind: 'network',
      message: 'Не удалось подтвердить отправку отзыва. Попробуйте ещё раз',
    };
  }

  let json: {
    ok?: boolean;
    feedbackId?: string;
    code?: string;
    message?: string;
    errors?: Record<string, string>;
    captchaExpired?: boolean;
  } | null = null;

  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (res.ok && json?.ok && typeof json.feedbackId === 'string') {
    return { ok: true, feedbackId: json.feedbackId };
  }

  if (res.status === 400 && json?.errors && typeof json.errors === 'object') {
    return {
      ok: false,
      kind: 'validation',
      errors: json.errors as FormErrors,
      captchaExpired: json.captchaExpired,
    };
  }

  return {
    ok: false,
    kind: 'network',
    captchaExpired: json?.captchaExpired,
    message: 'Не удалось подтвердить отправку отзыва. Попробуйте ещё раз',
  };
}
