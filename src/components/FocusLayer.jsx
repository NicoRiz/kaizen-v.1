import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// Keep focus inside a modal and restore it to a surviving control after a move.
export default function FocusLayer({ children, onClose }) {
  const root = useRef(null);
  const previousFocus = useRef(document.activeElement);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = previousFocus.current;
    const focusable = () => [...root.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]')]
      .filter(element => element.getClientRects().length);
    if (!root.current.contains(document.activeElement)) focusable()[0]?.focus();
    function keydown(event) {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && (document.activeElement === first || !root.current.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !root.current.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
      else document.querySelector('#pending-next-actions button, [data-next-actions-panel]')?.focus();
    };
  }, []);
  return createPortal(<div ref={root}>{children}</div>, document.body);
}
