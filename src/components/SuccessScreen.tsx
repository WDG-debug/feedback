import { Button, Flex, Panel, StatusBadge, Typography } from '@maxhub/max-ui';
import { useEffect, useRef } from 'react';

export interface SuccessScreenProps {
  feedbackId: string;
  callbackRequested: boolean;
  onGoToMenu: () => void;
}

/**
 * Final confirmation screen (TZ section 5.3 & criterion 10):
 * - Replaces the form completely so repeat submission from this screen is impossible
 * - Announces the confirmation message to screen readers
 * - Leaves only confirmation details and the "В меню" button
 */
export function SuccessScreen({ feedbackId, callbackRequested, onGoToMenu }: SuccessScreenProps) {
  const headingRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <Panel mode="primary" className="success-panel">
      <div
        ref={headingRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="success-focus-target"
      >
        <Flex direction="column" align="flex-start" gap={16}>
          <div className="success-icon" aria-hidden="true">
            ✓
          </div>

          <Typography.Text variant="subheader">
            Спасибо! Ваш отзыв о поездке отправлен
          </Typography.Text>

          {callbackRequested ? (
            <Typography.Text variant="body" color="secondary">
              Вы указали, что хотите получить обратный звонок
            </Typography.Text>
          ) : null}

          <Flex align="center" gap={8} wrap="wrap">
            <Typography.Text variant="description" color="secondary">
              Номер обращения:
            </Typography.Text>
            <StatusBadge status="positive" text={feedbackId} />
          </Flex>

          <div className="success-actions">
            <Button type="button" variant="secondary" size="large" onClick={onGoToMenu}>
              В меню
            </Button>
          </div>
        </Flex>
      </div>
    </Panel>
  );
}
