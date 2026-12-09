import { describe, expect, it } from 'vitest';

import { dialogDismissGuard } from '@/components/common/dialog-dismiss-guard';

describe('dialogDismissGuard', () => {
  it('holds Escape and outside clicks only while the form is dirty', () => {
    for (const dirty of [true, false]) {
      const guard = dialogDismissGuard(dirty);
      const escape = new Event('keydown', { cancelable: true });
      const outside = new Event('pointerdown', { cancelable: true });
      guard.onEscapeKeyDown(escape);
      guard.onInteractOutside(outside);
      expect(escape.defaultPrevented).toBe(dirty);
      expect(outside.defaultPrevented).toBe(dirty);
    }
  });
});
