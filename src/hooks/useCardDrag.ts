import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

interface Card {
  id: string;
  isLocked?: boolean;
}

// Keep the DOM in its original order until drop. Only unlocked slots participate.
export function useCardDrag<T extends Card>(items: T[], setItems: (items: T[]) => void, disabled: boolean) {
  const cancelRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => cancelRef.current?.(), [items, disabled]);

  return (event: ReactPointerEvent<HTMLDivElement>, item: T) => {
    if (disabled || item.isLocked || cancelRef.current || !event.isPrimary || event.button !== 0 ||
        (event.target as Element).closest('button, input')) return;

    if (event.pointerType === 'touch' && !(event.target as Element).closest('.card-drag-handle')) return;

    const card = event.currentTarget;
    const grid = card.parentElement!;
    const elements = grid.querySelectorAll<HTMLElement>(':scope > .file-item-card');
    if (elements.length !== items.length) return;
    const slots = items.map((value, index) => ({
      value, index, element: elements[index], rect: elements[index].getBoundingClientRect(),
    }));
    const movable = slots.filter(slot => !slot.value.isLocked);
    const locked = slots.filter(slot => slot.value.isLocked);
    const from = movable.findIndex(slot => slot.value.id === item.id);
    if (from < 0 || movable.length < 2) return;

    event.preventDefault();
    const { pointerId, clientX: startX, clientY: startY } = event;
    grid.setPointerCapture(pointerId);
    const origin = movable[from].rect;
    const main = grid.closest<HTMLElement>('.workspace-main');
    const scroller = main && getComputedStyle(main).overflowY === 'auto' ? main : document.documentElement;
    const initialScroll = scroller.scrollTop;
    const bounds = scroller === main ? main.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const clone = card.cloneNode(true) as HTMLElement;
    clone.inert = true;
    clone.classList.add('is-dragging');
    Object.assign(clone.style, {
      position: 'fixed', left: '0', top: '0', width: origin.width + 'px', height: origin.height + 'px',
      pointerEvents: 'none', zIndex: '9999', transition: 'none',
    });

    let x = startX;
    let y = startY;
    let frame = 0;
    let target = from;
    let preview = movable;
    const positionClone = () => {
      clone.style.transform = `translate3d(${origin.left + x - startX}px, ${origin.top + y - startY}px, 0) scale(1.04)`;
    };
    positionClone();
    document.body.appendChild(clone);
    grid.classList.add('is-reordering');
    card.classList.add('is-placeholder');

    // Hit-test the original slots, independent of any in-flight transitions.
    const findTarget = () => {
      const py = y + scroller.scrollTop - initialScroll;
      for (const { rect } of locked) {
        if (x >= rect.left && x <= rect.right && py >= rect.top && py <= rect.bottom) return from;
      }
      let nearest = from;
      let best = Infinity;
      for (let i = 0; i < movable.length; i++) {
        const r = movable[i].rect;
        const dx = x - (r.left + r.width / 2);
        const dy = py - (r.top + r.height / 2);
        const distance = dx * dx + dy * dy;
        if (distance < best) {
          best = distance;
          nearest = i;
        }
      }
      return nearest;
    };

    const updatePreview = (next: number) => {
      if (next === target) return;
      target = next;
      preview = movable.slice();
      const [dragged] = preview.splice(from, 1);
      preview.splice(next, 0, dragged);
      preview.forEach(({ element, rect }, i) => {
        if (element === card) return;
        const dest = movable[i].rect;
        element.style.translate = rect === dest ? '' : `${dest.left - rect.left}px ${dest.top - rect.top}px`;
      });
    };

    const render = () => {
      frame = 0;
      const edge = 56;
      const speed = Math.max(-18, Math.min(18,
        (Math.min(0, y - bounds.top - edge) + Math.max(0, y - bounds.bottom + edge)) / 3));
      if (speed) {
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (before !== scroller.scrollTop) schedule();
      }
      updatePreview(findTarget());
      positionClone();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      schedule();
    };

    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const cancel = () => {
      listeners.abort();
      cancelAnimationFrame(frame);
      if (grid.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId);
      clone.remove();
      grid.classList.remove('is-reordering');
      card.classList.remove('is-placeholder');
      movable.forEach(({ element }) => element.style.removeProperty('translate'));
      cancelRef.current = null;
    };
    cancelRef.current = cancel;
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return;
      // A fast release can precede the queued animation frame.
      x = e.clientX;
      y = e.clientY;
      updatePreview(findTarget());
      cancel();
      if (target === from) return;
      const result = items.slice();
      movable.forEach(({ index }, i) => { result[index] = preview[i].value; });
      setItems(result);
    }, options);
    const interrupted = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel();
    };
    grid.addEventListener('lostpointercapture', interrupted, options);
    window.addEventListener('pointercancel', interrupted, options);
    window.addEventListener('blur', cancel, options);
    window.addEventListener('resize', cancel, options);
    window.addEventListener('scroll', schedule, { ...options, capture: true });
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') cancel();
    }, options);
  };
}
