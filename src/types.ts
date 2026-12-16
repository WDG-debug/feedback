export type RatingValue = 1 | 2 | 3 | 4 | 5;

export type FeedbackTopic = 'gratitude' | 'remark' | 'suggestion' | 'other';

export interface FeedbackFormValues {
  tripDate: string;
  tripTime: string;
  routeFrom: string;
  routeTo: string;
  overallRating: RatingValue | null;
  punctualityRating: RatingValue | null;
  politenessRating: RatingValue | null;
  comfortRating: RatingValue | null;
  topic: FeedbackTopic | '';
  message: string;
  contactName: string;
  callbackRequested: boolean;
  phone: string;
  consent: boolean;
  captchaAnswer: string;
}

export type FieldName = keyof FeedbackFormValues;

export type FormErrors = Partial<Record<FieldName, string>>;

export const TOPIC_OPTIONS: ReadonlyArray<{ value: FeedbackTopic; label: string }> = [
  { value: 'gratitude', label: 'Благодарность' },
  { value: 'remark', label: 'Замечание' },
  { value: 'suggestion', label: 'Предложение' },
  { value: 'other', label: 'Другое' },
];

export const RATING_CAPTIONS: Record<RatingValue, string> = {
  1: '1 — очень плохо',
  2: '2 — плохо',
  3: '3 — удовлетворительно',
  4: '4 — хорошо',
  5: '5 — отлично',
};

export const EXTRA_RATING_FIELDS: ReadonlyArray<{
  key: 'punctualityRating' | 'politenessRating' | 'comfortRating';
  label: string;
}> = [
  { key: 'punctualityRating', label: 'Пунктуальность' },
  { key: 'politenessRating', label: 'Вежливость водителя' },
  { key: 'comfortRating', label: 'Комфорт поездки' },
];

export const FIELD_LIMITS = {
  routeMax: 250,
  messageMax: 2000,
  nameMax: 100,
} as const;

export const SERVICE_TIME_ZONE = 'Asia/Novosibirsk';

declare global {
  interface Window {
    WebApp?: {
      readonly platform?: 'ios' | 'android' | 'desktop' | 'web';
      openLink?: (url: string) => void;
      openMaxLink?: (url: string) => void;
      enableClosingConfirmation?: () => void;
      disableClosingConfirmation?: () => void;
      BackButton?: {
        show: () => void;
        hide: () => void;
        onClick: (cb: () => void) => void;
        offClick: (cb: () => void) => void;
      };
    };
  }
}
