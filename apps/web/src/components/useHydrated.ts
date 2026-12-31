'use client';

import { useSyncExternalStore } from 'react';

const never = () => () => {};

/**
 * False in the HTML of the server and until the scripts of the page have taken over. The browser itself sends a form
 * before that, so its button waits for this.
 * The change draws the component once more, and a field with a `value` loses in this what somebody has typed already.
 * Such a form gives its fields a `defaultValue` and reads them when it is sent.
 */
export const useHydrated = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
