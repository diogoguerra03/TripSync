import { useEffect, useRef, useState } from 'react';

type Focusable = { focus: () => void } | null | undefined;

/**
 * Puts the focus on a field that was just found invalid, once it can take it. A server's refusal
 * arrives while the field is still read-only for the request, and native ignores `focus()` on an
 * input that cannot be edited, so the focus waits for the render that makes it editable again.
 */
export function useFocusWhenEditable(editable: boolean) {
  const wanted = useRef<Focusable>(null);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (!editable || !wanted.current) return;
    const field = wanted.current;
    wanted.current = null;
    field.focus();
  }, [editable, asked]);

  return (field: Focusable) => {
    wanted.current = field;
    setAsked((n) => n + 1);
  };
}
