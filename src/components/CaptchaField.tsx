import { Button, Flex, Input, Spinner, Typography } from '@maxhub/max-ui';
import { forwardRef, useId } from 'react';
import type { CaptchaChallenge } from '../api';

export interface CaptchaFieldProps {
  challenge: CaptchaChallenge | null;
  loading: boolean;
  loadError: boolean;
  value: string;
  error?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onRefresh: () => void;
}

/**
 * Server-verified CAPTCHA block modeled directly after Appendix A:
 * "Введите символы *" + distorted code badge + blue "Обновить" button + text input "Введите капчу".
 */
export const CaptchaField = forwardRef<HTMLInputElement, CaptchaFieldProps>(function CaptchaField(
  { challenge, loading, loadError, value, error, disabled = false, onChange, onRefresh },
  inputRef,
) {
  const inputId = useId();
  const errorId = `${inputId}-error`;

  return (
    <div className="field-block">
      <label htmlFor={inputId} className="field-label">
        <Typography.Text variant="body">Введите символы</Typography.Text>
        <span className="required-star" aria-hidden="true">
          {' '}
          *
        </span>
      </label>

      <Flex align="center" gap={12} wrap="wrap" className="captcha-bar">
        <div className="captcha-box" aria-live="polite">
          {loading ? (
            <Spinner size={20} appearance="themed" />
          ) : challenge ? (
            <img
              src={challenge.imageDataUrl}
              alt="Защитный код с картинки"
              width={150}
              height={46}
              className="captcha-img"
            />
          ) : (
            <Typography.Text variant="description" color="secondary">
              Код не загружен
            </Typography.Text>
          )}
        </div>

        <Button
          type="button"
          size="small"
          variant="primary"
          disabled={disabled || loading}
          onClick={onRefresh}
          aria-label="Обновить защитный код (введённые данные формы сохранятся)"
        >
          Обновить
        </Button>
      </Flex>

      {loadError ? (
        <Typography.Text variant="description" className="field-error" role="alert">
          Не удалось загрузить защитный код. Нажмите «Обновить».
        </Typography.Text>
      ) : null}

      <Input
        ref={inputRef}
        id={inputId}
        value={value}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={12}
        placeholder="Введите капчу"
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={error ? 'form-input form-input--invalid' : 'form-input'}
        onChange={(event) => onChange(event.target.value)}
      />

      {error ? (
        <Typography.Text
          id={errorId}
          variant="description"
          className="field-error"
          role="alert"
        >
          {error}
        </Typography.Text>
      ) : null}
    </div>
  );
});
