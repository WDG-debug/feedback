import {
  Button,
  Container,
  Counter,
  Flex,
  Input,
  MaxUI,
  Panel,
  Switch,
  Textarea,
  Typography,
} from '@maxhub/max-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { fetchCaptcha, fetchServerMeta, submitFeedback } from './api';
import type { CaptchaChallenge } from './api';
import { CaptchaField } from './components/CaptchaField';
import { RatingScale } from './components/RatingScale';
import { SuccessScreen } from './components/SuccessScreen';
import { EXTRA_RATING_FIELDS, FIELD_LIMITS, TOPIC_OPTIONS } from './types';
import type { FeedbackFormValues, FeedbackTopic, FieldName, FormErrors, RatingValue } from './types';
import {
  createRequestId,
  FIELD_ORDER,
  formatPhoneInput,
  getTodayInNovosibirsk,
  validateForm,
} from './validation';

const INITIAL_VALUES: FeedbackFormValues = {
  tripDate: '',
  tripTime: '',
  routeFrom: '',
  routeTo: '',
  overallRating: null,
  punctualityRating: null,
  politenessRating: null,
  comfortRating: null,
  topic: '',
  message: '',
  contactName: '',
  callbackRequested: false,
  phone: '',
  consent: false,
  captchaAnswer: '',
};

const MENU_URL = (import.meta.env.VITE_MENU_URL as string | undefined) || '/menu.html';
const CONSENT_URL = (import.meta.env.VITE_CONSENT_URL as string | undefined) || '/consent.html';

function detectMaxPlatform(): 'ios' | 'android' | undefined {
  const bridgePlatform = window.WebApp?.platform;
  if (bridgePlatform === 'ios') return 'ios';
  if (bridgePlatform === 'android') return 'android';
  return undefined;
}

function FeedbackPage() {
  const [values, setValues] = useState<FeedbackFormValues>(INITIAL_VALUES);
  const [errors, setErrors] = useState<FormErrors>({});
  const [todayIso, setTodayIso] = useState<string>(() => getTodayInNovosibirsk());

  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaLoading, setCaptchaLoading] = useState<boolean>(true);
  const [captchaLoadError, setCaptchaLoadError] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitBannerError, setSubmitBannerError] = useState<string>('');
  const [submittedResult, setSubmittedResult] = useState<{
    feedbackId: string;
    callbackRequested: boolean;
  } | null>(null);

  // Idempotency key stays stable across retries of the same submission (TZ criterion 9),
  // and rotates only when form payload actually changes after a non-network edit.
  const requestIdRef = useRef<string>(createRequestId());
  const inFlightRef = useRef<boolean>(false);

  // Refs to every focusable field in exact TZ section 4 order for first-error focus management (TZ 5.1)
  const fieldRefs = useRef<Partial<Record<FieldName, HTMLElement | null>>>({});

  const registerRef = useCallback(
    (name: FieldName) => (el: HTMLElement | null) => {
      fieldRefs.current[name] = el;
    },
    [],
  );

  const loadNewCaptcha = useCallback(async (clearAnswer: boolean) => {
    setCaptchaLoading(true);
    setCaptchaLoadError(false);
    try {
      const next = await fetchCaptcha();
      setCaptcha(next);
      if (clearAnswer) {
        setValues((prev) => ({ ...prev, captchaAnswer: '' }));
      }
    } catch {
      setCaptcha(null);
      setCaptchaLoadError(true);
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchServerMeta().then((meta) => {
      if (active && meta?.today) {
        setTodayIso(meta.today);
      }
    });
    void fetchCaptcha()
      .then((initialCaptcha) => {
        if (active) {
          setCaptcha(initialCaptcha);
          setCaptchaLoadError(false);
        }
      })
      .catch(() => {
        if (active) {
          setCaptcha(null);
          setCaptchaLoadError(true);
        }
      })
      .finally(() => {
        if (active) {
          setCaptchaLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const isDirty = useMemo(() => {
    return (
      values.tripDate !== '' ||
      values.tripTime !== '' ||
      values.routeFrom !== '' ||
      values.routeTo !== '' ||
      values.overallRating !== null ||
      values.punctualityRating !== null ||
      values.politenessRating !== null ||
      values.comfortRating !== null ||
      values.topic !== '' ||
      values.message !== '' ||
      values.contactName !== '' ||
      values.callbackRequested ||
      values.consent
    );
  }, [values]);

  // Integrate with MAX Bridge closing confirmation & BackButton when running inside MAX
  const handleGoToMenu = useCallback(() => {
    window.WebApp?.disableClosingConfirmation?.();
    if (MENU_URL.startsWith('https://max.ru/') && window.WebApp?.openMaxLink) {
      window.WebApp.openMaxLink(MENU_URL);
      return;
    }
    window.location.assign(MENU_URL);
  }, []);

  useEffect(() => {
    if (isDirty && !submittedResult) {
      window.WebApp?.enableClosingConfirmation?.();
    } else {
      window.WebApp?.disableClosingConfirmation?.();
    }
  }, [isDirty, submittedResult]);

  useEffect(() => {
    const backBtn = window.WebApp?.BackButton;
    if (!backBtn) return;
    backBtn.show();
    backBtn.onClick(handleGoToMenu);
    return () => {
      backBtn.offClick(handleGoToMenu);
      backBtn.hide();
    };
  }, [handleGoToMenu]);

  const updateField = <K extends FieldName>(field: K, value: FeedbackFormValues[K]) => {
    // Rotate idempotency key when user edits form data (not when simply re-entering a refreshed CAPTCHA)
    if (field !== 'captchaAnswer') {
      requestIdRef.current = createRequestId();
    }
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const copy = { ...prev };
      delete copy[field];
      return copy;
    });
    if (submitBannerError) {
      setSubmitBannerError('');
    }
  };

  const focusFirstError = (errMap: FormErrors) => {
    for (const field of FIELD_ORDER) {
      if (errMap[field]) {
        const el = fieldRefs.current[field];
        if (el && typeof el.focus === 'function') {
          el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          window.setTimeout(() => el.focus(), 20);
        }
        break;
      }
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlightRef.current || submitting || submittedResult) return;

    setSubmitBannerError('');

    const clientErrors = validateForm(values, todayIso);
    if (!captcha) {
      clientErrors.captchaAnswer = 'Обновите защитный код и введите символы с картинки';
    }

    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      focusFirstError(clientErrors);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);

    try {
      const result = await submitFeedback({
        requestId: requestIdRef.current,
        captchaToken: captcha!.token,
        values,
      });

      if (result.ok) {
        setSubmittedResult({
          feedbackId: result.feedbackId,
          callbackRequested: values.callbackRequested,
        });
        return;
      }

      if (result.captchaExpired) {
        await loadNewCaptcha(true);
      }

      if (result.kind === 'validation') {
        setErrors(result.errors);
        focusFirstError(result.errors);
      } else {
        setSubmitBannerError(result.message);
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const messageLength = values.message.length;
  const isLowRating = values.overallRating !== null && values.overallRating <= 2;
  const isMessageRequired = values.topic === 'other';

  return (
    <Container fullWidth className="page-shell">
      <div className="page-topbar">
        <h1 className="page-heading">ОБРАТНАЯ СВЯЗЬ О ПОЕЗДКЕ</h1>
        <div className="page-menu-row">
          <Button
            type="button"
            variant="secondary"
            size="small"
            className="menu-btn"
            onClick={handleGoToMenu}
          >
            В меню
          </Button>
        </div>
      </div>

      {submittedResult ? (
        <SuccessScreen
          feedbackId={submittedResult.feedbackId}
          callbackRequested={submittedResult.callbackRequested}
          onGoToMenu={handleGoToMenu}
        />
      ) : (
        <Panel mode="primary" className="form-panel">
          <p className="intro-lead">
            Оцените поездку на социальном такси. Ваш отзыв поможет улучшить качество обслуживания
          </p>

          <p className="required-legend">
            <span className="required-star" aria-hidden="true">
              *
            </span>{' '}
            Обязательно для заполнения
          </p>

          <form noValidate onSubmit={handleSubmit} className="feedback-form">
            {/* 1. Дата поездки (Да) + 2. Время поездки (Нет) */}
            <div className="two-col-grid">
              <div className="field-block">
                <label htmlFor="field-tripDate" className="field-label">
                  <Typography.Text variant="body">Дата поездки</Typography.Text>
                  <span className="required-star" aria-hidden="true">
                    {' '}
                    *
                  </span>
                </label>
                <Input
                  ref={registerRef('tripDate')}
                  id="field-tripDate"
                  type="date"
                  min="2000-01-01"
                  max={todayIso}
                  value={values.tripDate}
                  disabled={submitting}
                  aria-required="true"
                  aria-invalid={errors.tripDate ? true : undefined}
                  aria-describedby={errors.tripDate ? 'err-tripDate' : undefined}
                  className={errors.tripDate ? 'form-input form-input--invalid' : 'form-input'}
                  onChange={(e) => updateField('tripDate', e.target.value)}
                />
                {errors.tripDate ? (
                  <Typography.Text
                    id="err-tripDate"
                    variant="description"
                    className="field-error"
                    role="alert"
                  >
                    {errors.tripDate}
                  </Typography.Text>
                ) : null}
              </div>

              <div className="field-block">
                <label htmlFor="field-tripTime" className="field-label">
                  <Typography.Text variant="body">Время поездки</Typography.Text>
                </label>
                <Input
                  ref={registerRef('tripTime')}
                  id="field-tripTime"
                  type="time"
                  value={values.tripTime}
                  disabled={submitting}
                  aria-invalid={errors.tripTime ? true : undefined}
                  aria-describedby={errors.tripTime ? 'err-tripTime hint-tripTime' : 'hint-tripTime'}
                  className={errors.tripTime ? 'form-input form-input--invalid' : 'form-input'}
                  onChange={(e) => updateField('tripTime', e.target.value)}
                />
                <Typography.Text
                  id="hint-tripTime"
                  variant="description"
                  color="secondary"
                  className="field-hint"
                >
                  Помогает сотруднику определить поездку (формат ЧЧ:ММ)
                </Typography.Text>
                {errors.tripTime ? (
                  <Typography.Text
                    id="err-tripTime"
                    variant="description"
                    className="field-error"
                    role="alert"
                  >
                    {errors.tripTime}
                  </Typography.Text>
                ) : null}
              </div>
            </div>

            {/* 3. Маршрут поездки: «Откуда» и «Куда», до 250 символов каждое */}
            <fieldset className="field-fieldset">
              <legend className="field-legend">
                <Typography.Text variant="body-strong">Маршрут поездки</Typography.Text>
              </legend>

              <div className="two-col-grid">
                <div className="field-block">
                  <label htmlFor="field-routeFrom" className="field-label">
                    <Typography.Text variant="body">Откуда</Typography.Text>
                  </label>
                  <Input
                    ref={registerRef('routeFrom')}
                    id="field-routeFrom"
                    value={values.routeFrom}
                    maxLength={FIELD_LIMITS.routeMax}
                    disabled={submitting}
                    placeholder="Адрес или ориентир отправления"
                    withClearButton
                    aria-invalid={errors.routeFrom ? true : undefined}
                    aria-describedby={errors.routeFrom ? 'err-routeFrom' : undefined}
                    className={errors.routeFrom ? 'form-input form-input--invalid' : 'form-input'}
                    onChange={(e) => updateField('routeFrom', e.target.value)}
                  />
                  {errors.routeFrom ? (
                    <Typography.Text
                      id="err-routeFrom"
                      variant="description"
                      className="field-error"
                      role="alert"
                    >
                      {errors.routeFrom}
                    </Typography.Text>
                  ) : null}
                </div>

                <div className="field-block">
                  <label htmlFor="field-routeTo" className="field-label">
                    <Typography.Text variant="body">Куда</Typography.Text>
                  </label>
                  <Input
                    ref={registerRef('routeTo')}
                    id="field-routeTo"
                    value={values.routeTo}
                    maxLength={FIELD_LIMITS.routeMax}
                    disabled={submitting}
                    placeholder="Адрес или пункт назначения"
                    withClearButton
                    aria-invalid={errors.routeTo ? true : undefined}
                    aria-describedby={errors.routeTo ? 'err-routeTo' : undefined}
                    className={errors.routeTo ? 'form-input form-input--invalid' : 'form-input'}
                    onChange={(e) => updateField('routeTo', e.target.value)}
                  />
                  {errors.routeTo ? (
                    <Typography.Text
                      id="err-routeTo"
                      variant="description"
                      className="field-error"
                      role="alert"
                    >
                      {errors.routeTo}
                    </Typography.Text>
                  ) : null}
                </div>
              </div>
            </fieldset>

            {/* 4. Общая оценка поездки (Да, 1–5, без выбора по умолчанию) */}
            <RatingScale
              ref={registerRef('overallRating')}
              id="field-overallRating"
              label="Общая оценка поездки"
              required
              showScaleHint
              value={values.overallRating}
              error={errors.overallRating}
              disabled={submitting}
              onChange={(next) => updateField('overallRating', next)}
            />

            {/* 5. Дополнительные оценки (Нет: Пунктуальность, Вежливость водителя, Комфорт поездки) */}
            <fieldset className="field-fieldset">
              <legend className="field-legend">
                <Typography.Text variant="body-strong">Дополнительные оценки</Typography.Text>
              </legend>
              <Typography.Text variant="description" color="secondary" className="legend-sub">
                Можно не заполнять; повторное нажатие на выбранный балл снимает оценку
              </Typography.Text>

              <Flex direction="column" align="stretch" gap={14}>
                {EXTRA_RATING_FIELDS.map(({ key, label }) => (
                  <RatingScale
                    key={key}
                    ref={registerRef(key)}
                    id={`field-${key}`}
                    label={label}
                    allowClear
                    value={values[key]}
                    error={errors[key]}
                    disabled={submitting}
                    onChange={(next: RatingValue | null) => updateField(key, next)}
                  />
                ))}
              </Flex>
            </fieldset>

            {/* 6. Тема отзыва (Нет, без предвыбранного значения, можно снять выбор) */}
            <div className="field-block">
              <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
                <span id="topic-group-label" className="field-label">
                  <Typography.Text variant="body">Тема отзыва</Typography.Text>
                </span>
                {values.topic !== '' ? (
                  <button
                    type="button"
                    className="rating-clear-btn"
                    disabled={submitting}
                    onClick={() => {
                      updateField('topic', '');
                      setErrors((prev) => {
                        if (!prev.message) return prev;
                        const copy = { ...prev };
                        delete copy.message;
                        return copy;
                      });
                    }}
                  >
                    Сбросить тему
                  </button>
                ) : null}
              </Flex>

              <div
                role="radiogroup"
                aria-labelledby="topic-group-label"
                className="topic-grid"
              >
                {TOPIC_OPTIONS.map((opt, idx) => {
                  const active = values.topic === opt.value;
                  return (
                    <button
                      key={opt.value}
                      ref={idx === 0 ? registerRef('topic') : undefined}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={submitting}
                      className={active ? 'topic-chip topic-chip--active' : 'topic-chip'}
                      onClick={() => {
                        const nextTopic: FeedbackTopic | '' = active ? '' : opt.value;
                        updateField('topic', nextTopic);
                        if (nextTopic !== 'other') {
                          setErrors((prev) => {
                            if (!prev.message) return prev;
                            const copy = { ...prev };
                            delete copy.message;
                            return copy;
                          });
                        }
                      }}
                    >
                      <span>{opt.label}</span>
                      {active ? (
                        <span className="topic-chip__check" aria-hidden="true">
                          ✓
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {errors.topic ? (
                <Typography.Text variant="description" className="field-error" role="alert">
                  {errors.topic}
                </Typography.Text>
              ) : null}
            </div>

            {/* 7. Ваш отзыв (Условно: обязательно при теме «Другое», до 2000 символов, счётчик) */}
            <div className="field-block">
              <Flex align="center" justify="space-between" gap={8}>
                <label htmlFor="field-message" className="field-label">
                  <Typography.Text variant="body">Ваш отзыв</Typography.Text>
                  {isMessageRequired ? (
                    <span className="required-star" aria-hidden="true">
                      {' '}
                      *
                    </span>
                  ) : null}
                </label>

                <Flex align="center" gap={6} aria-live="off">
                  <Counter
                    value={messageLength}
                    variant={messageLength >= FIELD_LIMITS.messageMax ? 'attention' : 'mute'}
                  />
                  <Typography.Text variant="description" color="secondary">
                    / {FIELD_LIMITS.messageMax}
                  </Typography.Text>
                </Flex>
              </Flex>

              {isLowRating && !values.message.trim() ? (
                <Typography.Text variant="description" color="secondary" className="low-rating-prompt">
                  Расскажите, что пошло не так — это поможет нам разобрать ситуацию (поле необязательно).
                </Typography.Text>
              ) : null}

              <Textarea
                ref={registerRef('message')}
                id="field-message"
                mode="secondary"
                rows={4}
                maxLength={FIELD_LIMITS.messageMax}
                value={values.message}
                disabled={submitting}
                placeholder={
                  isMessageRequired
                    ? 'Опишите ваше обращение'
                    : 'Поделитесь впечатлениями, замечанием или благодарностью'
                }
                aria-required={isMessageRequired ? 'true' : undefined}
                aria-invalid={errors.message ? true : undefined}
                aria-describedby={
                  errors.message ? 'hint-message-privacy err-message' : 'hint-message-privacy'
                }
                className={errors.message ? 'form-textarea form-textarea--invalid' : 'form-textarea'}
                onChange={(e) => updateField('message', e.target.value)}
              />

              <Typography.Text
                id="hint-message-privacy"
                variant="description"
                color="secondary"
                className="field-hint"
              >
                Не указывайте паспортные данные и сведения о здоровье
              </Typography.Text>

              {errors.message ? (
                <Typography.Text
                  id="err-message"
                  variant="description"
                  className="field-error"
                  role="alert"
                >
                  {errors.message}
                </Typography.Text>
              ) : null}
            </div>

            {/* 8. Как к вам обращаться (Нет, до 100 символов) */}
            <div className="field-block">
              <label htmlFor="field-contactName" className="field-label">
                <Typography.Text variant="body">Как к вам обращаться</Typography.Text>
              </label>
              <Input
                ref={registerRef('contactName')}
                id="field-contactName"
                value={values.contactName}
                maxLength={FIELD_LIMITS.nameMax}
                disabled={submitting}
                autoComplete="name"
                placeholder="Например, Анна Ивановна"
                withClearButton
                aria-invalid={errors.contactName ? true : undefined}
                aria-describedby={errors.contactName ? 'err-contactName' : undefined}
                className={errors.contactName ? 'form-input form-input--invalid' : 'form-input'}
                onChange={(e) => updateField('contactName', e.target.value)}
              />
              {errors.contactName ? (
                <Typography.Text
                  id="err-contactName"
                  variant="description"
                  className="field-error"
                  role="alert"
                >
                  {errors.contactName}
                </Typography.Text>
              ) : null}
            </div>

            {/* 9. Прошу связаться со мной (Переключатель, по умолчанию выключен) */}
            <div className="field-block switch-row-block">
              <label className="switch-row">
                <Switch
                  ref={registerRef('callbackRequested')}
                  checked={values.callbackRequested}
                  disabled={submitting}
                  onChange={(e) => {
                    const next = e.target.checked;
                    updateField('callbackRequested', next);
                    if (!next) {
                      setErrors((prev) => {
                        if (!prev.phone) return prev;
                        const copy = { ...prev };
                        delete copy.phone;
                        return copy;
                      });
                    }
                  }}
                />
                <Typography.Text variant="body">Прошу связаться со мной</Typography.Text>
              </label>
            </div>

            {/* 10. Телефон (Показывается только при включённом переключателе; маска +7 (XXX) XXX-XX-XX) */}
            {values.callbackRequested ? (
              <div className="field-block">
                <label htmlFor="field-phone" className="field-label">
                  <Typography.Text variant="body">Телефон</Typography.Text>
                  <span className="required-star" aria-hidden="true">
                    {' '}
                    *
                  </span>
                </label>
                <Input
                  ref={registerRef('phone')}
                  id="field-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={values.phone}
                  disabled={submitting}
                  placeholder="+7 (___) ___-__-__"
                  aria-required="true"
                  aria-invalid={errors.phone ? true : undefined}
                  aria-describedby={errors.phone ? 'err-phone' : undefined}
                  className={errors.phone ? 'form-input form-input--invalid' : 'form-input'}
                  onChange={(e) => updateField('phone', formatPhoneInput(e.target.value))}
                />
                {errors.phone ? (
                  <Typography.Text
                    id="err-phone"
                    variant="description"
                    className="field-error"
                    role="alert"
                  >
                    {errors.phone}
                  </Typography.Text>
                ) : null}
              </div>
            ) : null}

            {/* 11. Защита от автоотправки (CAPTCHA с проверкой на сервере) и 12. Согласие —
                строго в порядке раздела 4 ТЗ: Согласие -> Защита от автоотправки -> Кнопки */}
            <div className="field-block switch-row-block">
              <div className="switch-row">
                <Switch
                  ref={registerRef('consent')}
                  id="field-consent"
                  checked={values.consent}
                  disabled={submitting}
                  aria-required="true"
                  aria-invalid={errors.consent ? true : undefined}
                  aria-describedby={errors.consent ? 'err-consent' : undefined}
                  onChange={(e) => updateField('consent', e.target.checked)}
                />
                <div className="consent-text">
                  <label htmlFor="field-consent" className="consent-label">
                    Даю согласие на обработку персональных данных
                  </label>{' '}
                  (
                  <a
                    href={CONSENT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="consent-link"
                    onClick={(e) => {
                      if (CONSENT_URL.startsWith('http') && window.WebApp?.openLink) {
                        e.preventDefault();
                        window.WebApp.openLink(CONSENT_URL);
                      }
                    }}
                  >
                    документ об обработке персональных данных
                  </a>
                  )
                  <span className="required-star" aria-hidden="true">
                    {' '}
                    *
                  </span>
                </div>
              </div>

              {errors.consent ? (
                <Typography.Text
                  id="err-consent"
                  variant="description"
                  className="field-error"
                  role="alert"
                >
                  {errors.consent}
                </Typography.Text>
              ) : null}
            </div>

            {/* Защита от автоотправки (CAPTCHA) */}
            <CaptchaField
              ref={registerRef('captchaAnswer')}
              challenge={captcha}
              loading={captchaLoading}
              loadError={captchaLoadError}
              value={values.captchaAnswer}
              error={errors.captchaAnswer}
              disabled={submitting}
              onChange={(val) => updateField('captchaAnswer', val)}
              onRefresh={() => {
                setErrors((prev) => {
                  if (!prev.captchaAnswer) return prev;
                  const copy = { ...prev };
                  delete copy.captchaAnswer;
                  return copy;
                });
                void loadNewCaptcha(true);
              }}
            />

            {/* Сообщение об ошибке / тайм-ауте отправки (доступно программам экранного доступа) */}
            {submitBannerError ? (
              <div className="submit-error-banner" role="alert" aria-live="assertive">
                <Typography.Text variant="body">{submitBannerError}</Typography.Text>
              </div>
            ) : null}

            {/* Кнопки: «Отправить отзыв» (во время отправки «Отправляем…» и недоступна) и «В меню» */}
            <Flex align="center" gap={12} wrap="wrap" className="submit-actions">
              <Button
                type="submit"
                variant="primary"
                size="large"
                loading={submitting}
                disabled={submitting}
                className="submit-btn"
              >
                {submitting ? 'Отправляем…' : 'Отправить отзыв'}
              </Button>

              <Button
                type="button"
                variant="secondary"
                size="large"
                disabled={submitting}
                onClick={handleGoToMenu}
              >
                В меню
              </Button>
            </Flex>
          </form>
        </Panel>
      )}
    </Container>
  );
}

export default function Root() {
  const platform = useMemo(() => detectMaxPlatform(), []);

  return (
    <MaxUI platform={platform} colorScheme="light" resetBody className="feedback-root">
      <FeedbackPage />
    </MaxUI>
  );
}
