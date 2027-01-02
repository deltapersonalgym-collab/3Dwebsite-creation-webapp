import { useState, type RefCallback } from 'react';

/**
 * For a text field with a `value` in the HTML of the server. What somebody types there before the scripts of the page
 * have taken over stands in the field, but no state knows of it, and the next change of the component would empty the
 * field again. This ref hands it to the state.
 */
export function useEarlyText(
  take: (text: string) => void,
): RefCallback<HTMLInputElement | HTMLTextAreaElement> {
  const [ref] = useState(() => (field: HTMLInputElement | HTMLTextAreaElement | null) => {
    if (field && field.value !== field.defaultValue) take(field.value);
  });
  return ref;
}
