import { Flex, Typography } from '@maxhub/max-ui';
import { forwardRef, useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { RATING_CAPTIONS } from '../types';
import type { RatingValue } from '../types';

const VALUES: ReadonlyArray<RatingValue> = [1, 2, 3, 4, 5];

export interface RatingScaleProps {
  id?: string;
  label: string;
  required?: boolean;
  allowClear?: boolean;
  showScaleHint?: boolean;
  value: RatingValue | null;
  error?: string;
  disabled?: boolean;
  onChange: (next: RatingValue | null) => void;
}

/**
 * Accessible 1–5 rating scale built with ARIA radiogroup semantics:
 * - Each button announces "Оценка N из 5" (TZ section 5.1)
 * - Arrow keys move between ratings; selected item has a distinct border, checkmark and bold weight (not color-only)
 * - Optional ratings can be cleared either by clicking the active value again or via "Снять оценку"
 */
export const RatingScale = forwardRef<HTMLButtonElement, RatingScaleProps>(function RatingScale(
  { id, label, required = false, allowClear = false, showScaleHint = false, value, error, disabled = false, onChange },
  firstButtonRef,
) {
  const autoId = useId();
  const groupId = id ?? autoId;
  const labelId = `${groupId}-label`;
  const errorId = `${groupId}-error`;
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    let nextIndex: number | null = null;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      nextIndex = (index + 1) % VALUES.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      nextIndex = (index - 1 + VALUES.length) % VALUES.length;
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && allowClear && value !== null) {
      event.preventDefault();
      onChange(null);
      return;
    }

    if (nextIndex !== null) {
      const nextVal = VALUES[nextIndex];
      onChange(nextVal);
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="field-block">
      <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
        <label id={labelId} className="field-label">
          <Typography.Text variant="body">{label}</Typography.Text>
          {required ? (
            <span className="required-star" aria-hidden="true">
              {' '}
              *
            </span>
          ) : null}
        </label>

        {allowClear && value !== null ? (
          <button
            type="button"
            className="rating-clear-btn"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            Снять оценку
          </button>
        ) : null}
      </Flex>

      {showScaleHint ? (
        <Typography.Text variant="description" color="secondary" className="field-subhint">
          1 — очень плохо, 5 — отлично
        </Typography.Text>
      ) : null}

      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={error ? 'rating-group rating-group--invalid' : 'rating-group'}
      >
        {VALUES.map((num, index) => {
          const selected = value === num;
          const tabIndex = value === null ? (index === 0 ? 0 : -1) : selected ? 0 : -1;

          return (
            <button
              key={num}
              ref={(el) => {
                buttonRefs.current[index] = el;
                if (index === 0) {
                  if (typeof firstButtonRef === 'function') {
                    firstButtonRef(el);
                  } else if (firstButtonRef) {
                    firstButtonRef.current = el;
                  }
                }
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Оценка ${num} из 5`}
              tabIndex={tabIndex}
              disabled={disabled}
              className={selected ? 'rating-btn rating-btn--selected' : 'rating-btn'}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onClick={() => {
                if (allowClear && selected) {
                  onChange(null);
                } else {
                  onChange(num);
                }
              }}
            >
              <span className="rating-btn__num">{num}</span>
              {selected ? (
                <span className="rating-btn__mark" aria-hidden="true">
                  ✓
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {value !== null ? (
        <Typography.Text variant="description" color="secondary" className="rating-selected-caption">
          Выбрано: {RATING_CAPTIONS[value]}
        </Typography.Text>
      ) : null}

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
