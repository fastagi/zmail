import type { DesignBlock } from '@/features/mailbox/utils/template-design';

/** Stands for the brand name in library wording; replaced before a template is shown or used. */
export const BRAND_MARK = '[[brand]]';

/** Short forms for library content. Ids only need to be unique within one template. */
export const heading = (text: string): DesignBlock => ({
  id: 'heading',
  type: 'heading',
  text,
  size: 'large',
  align: 'left',
});

export const text = (value: string): DesignBlock => ({
  id: 'body',
  type: 'text',
  text: value,
  align: 'left',
});

export const button = (label: string, url: string): DesignBlock => ({
  id: 'button',
  type: 'button',
  label,
  url,
  align: 'left',
});

export const footer = (value: string): DesignBlock => ({
  id: 'footer',
  type: 'footer',
  text: value,
  align: 'left',
});
