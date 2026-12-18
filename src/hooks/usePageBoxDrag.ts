import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

type Box = { xPct: number; yPct: number; widthPct: number; heightPct: number };
type Point = { x: number; y: number };

export function drawnBox(start: Point, end: Point, rect: DOMRect): Box {
  return {
    xPct: Math.min(start.x, end.x) / rect.width,
    yPct: Math.min(start.y, end.y) / rect.height,
    widthPct: Math.abs(end.x - start.x) / rect.width,
    heightPct: Math.abs(end.y - start.y) / rect.height,
  };
}

// Write only the preview during the gesture. React owns the committed rectangle.
export function usePageBoxDrag() {
  const overlayRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => cancelRef.current?.(), []);

  const begin = (
    e: ReactPointerEvent<HTMLDivElement>,
    compute: (start: Point, end: Point, rect: DOMRect) => Box,
    commit: (box: Box, rect: DOMRect) => void,
  ) => {
    const page = overlayRef.current;
    const preview = previewRef.current;
    if (!page || !preview || cancelRef.current || !e.isPrimary || e.button !== 0) return;
    const rect = page.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    e.preventDefault();
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    const { pointerId } = e;
    e.currentTarget.setPointerCapture(pointerId);
    const point = (event: { clientX: number; clientY: number }): Point => ({
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
    });
    const start = point(e);
    let latest = e.nativeEvent;
    let frame = 0;
    const { style } = preview;
    const original = { left: style.left, top: style.top, width: style.width, height: style.height, display: style.display };
    page.dataset.dragging = 'true';
    const render = () => {
      frame = 0;
      const box = compute(start, point(latest), rect);
      style.left = box.xPct * 100 + '%';
      style.top = box.yPct * 100 + '%';
      style.width = box.widthPct * 100 + '%';
      style.height = box.heightPct * 100 + '%';
      style.display = 'block';
    };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const target = e.currentTarget;
    const cancel = () => {
      controller.abort();
      cancelAnimationFrame(frame);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      Object.assign(style, original);
      delete page.dataset.dragging;
      cancelRef.current = null;
    };
    cancelRef.current = cancel;
    window.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      latest = event;
      if (!frame) frame = requestAnimationFrame(render);
    }, options);
    window.addEventListener('pointerup', event => {
      if (event.pointerId !== pointerId) return;
      const box = compute(start, point(event), rect);
      cancel();
      commit(box, rect);
    }, options);
    const interrupt = (event: PointerEvent) => {
      if (event.pointerId === pointerId) cancel();
    };
    target.addEventListener('lostpointercapture', interrupt, options);
    window.addEventListener('pointercancel', interrupt, options);
    window.addEventListener('blur', cancel, options);
    window.addEventListener('resize', cancel, options);
    window.addEventListener('scroll', () => {
      const next = page.getBoundingClientRect();
      rect.x = next.x;
      rect.y = next.y;
      if (!frame) frame = requestAnimationFrame(render);
    }, { ...options, capture: true });
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') cancel();
    }, options);
  };
  return { overlayRef, previewRef, begin };
}
