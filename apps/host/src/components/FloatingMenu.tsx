import { tr } from '../lib/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { measureFrame, placeAnchored, snapToScreenGrid, watchDensity } from '../lib/overlay-place';
const MENU_ITEMS = '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)';
export function FloatingMenu({ anchor, point, above, overDialog, title, onClose, children, width = 232, menuClassName }: {
    anchor?: HTMLElement | null;
    /** Open at a point on the screen (a right-click): the menu starts at the pointer instead of under an element. */
    point?: { x: number; y: number } | null;
    /** Open above this element's top edge, not above the anchor: a menu whose button sits inside a box clears the box. */
    above?: HTMLElement | null;
    /** Draw over a dialog even when no anchor element sits inside one (a menu opened at the pointer). */
    overDialog?: boolean;
    title: string;
    onClose: () => void;
    children: React.ReactNode;
    width?: number;
    /** Extra class for the menu panel itself (a menu with its own item rules). */
    menuClassName?: string;
}) {
    const ref = useRef<HTMLDivElement>(null);
    /* The box the panel must clear, read in the effect: a node written inline is a
       new value on every render and would re-run the placement each time. */
    const ceilingRef = useRef<HTMLElement | null>(null);
    ceilingRef.current = above ?? null;
    const placeRef = useRef<() => void>(() => {});
    const placedKey = useRef('');
    const [placed, setPlaced] = useState<{ left: number; top: number; maxWidth?: number; maxHeight?: number }>({ left: 12, top: 12 });
    const pointX = point?.x, pointY = point?.y;
    useLayoutEffect(() => {
        // Placed in visual pixels and written in the page's own pixels (lib/overlay-place.ts): the page may be scaled by "Interface size" (#4653).
        const place = () => {
            const el = ref.current;
            const { scale, viewport } = measureFrame();
            const atPoint = pointX !== undefined && pointY !== undefined;
            const rect = atPoint ? { left: pointX, top: pointY, right: pointX, bottom: pointY } : anchor?.getBoundingClientRect();
            const ceiling = ceilingRef.current?.getBoundingClientRect().top;
            const natural = el ? Math.max(el.getBoundingClientRect().height, el.scrollHeight * scale) : 200 * scale;
            const home = { left: 12, top: 12, right: 12, bottom: 12 };
            /* The panel keeps the anchor's left edge and its room below, but its room above starts at the box's top: opening above it clears the box. */
            /* A DOMRect has no own properties: its fields are copied one by one. A pointer position is already a box. */
            const box = rect && !atPoint && ceiling !== undefined
                ? { left: rect.left, top: Math.min(rect.top, ceiling), right: rect.right, bottom: rect.bottom }
                : rect;
            const p = placeAnchored({ anchor: box ?? home, size: { width: width * scale, height: natural }, viewport, scale, ...(atPoint ? { gapBelow: 0, gapAbove: 0 } : {}) });
            // Skip a placement that changes nothing: the layout effect below runs on every render, and a new state object would loop.
            const snapped = snapToScreenGrid({ left: p.left, top: p.top }, scale, window.devicePixelRatio || 1);
            const key = `${p.maxWidth}|${p.maxHeight}|${snapped.left}|${snapped.top}`;
            if (key === placedKey.current)
                return;
            placedKey.current = key;
            // The screen's own pixel grid, not whole CSS pixels: see snapToScreenGrid.
            setPlaced({ ...snapToScreenGrid({ left: p.left, top: p.top }, scale, window.devicePixelRatio || 1), maxWidth: p.maxWidth, maxHeight: p.maxHeight });
        };
        placeRef.current = place;
        place();
        /* The panel's content can arrive after it opens (the Skills list loads asynchronously): place it again when its size changes, or a panel
           that fitted above its anchor while short grows down past the bottom of the window. */
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
        if (resize && ref.current) resize.observe(ref.current);
        // A window that moves to another screen may keep its CSS position between two screen pixels: place again (lib/overlay-place.ts).
        const stopDensity = watchDensity(place);
        (ref.current?.querySelector<HTMLElement>(MENU_ITEMS) ?? ref.current)?.focus();
        const outside = (e: PointerEvent) => {
            const target = e.target as Node;
            if (!ref.current?.contains(target) && !anchor?.contains(target) && !(target instanceof Element && target.closest('.anchored-popover')))
                onClose();
        };
        document.addEventListener('pointerdown', outside);
        window.addEventListener('resize', place);
        return () => { resize?.disconnect(); document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', place); stopDensity(); if (anchor?.isConnected)
            anchor.focus({ preventScroll: true }); };
    }, [anchor, width, pointX, pointY]);
    /* Content can load after the menu opens (the Skills list): place it again in the same commit, before the browser paints, so it is
       never shown at the short loading position with the loaded height hanging below the window. */
    useLayoutEffect(() => { placeRef.current(); });
    /* The plate carries the layer and the shadow: the menu itself is clipped to
       its cut shape, so a click in the cut corner reaches the page behind. */
    return createPortal(<div className="menu-plate" style={{ zIndex: anchor?.closest('[role="dialog"]') || overDialog ? 'var(--layer-dialog-popover)' : 'var(--layer-popover)' }}><div className={menuClassName ? `menu ${menuClassName}` : 'menu'} role="menu" aria-label={tr(title)} ref={ref} tabIndex={-1} style={{ ...placed, width, maxWidth: placed.maxWidth ?? 'calc(100dvw - 24px)', maxHeight: placed.maxHeight ?? 'calc(100dvh - 24px)', overflowY: 'auto' }} onKeyDown={e => {
            const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? []);
            const at = nodes.indexOf(document.activeElement as HTMLElement);
            if (['Escape', 'Tab'].includes(e.key)) {
                e.preventDefault();
                e.stopPropagation();
                onClose();
            }
            if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                nodes[e.key === 'Home' ? 0 : e.key === 'End' ? nodes.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length]?.focus();
            }
        }}>{tr(children)}</div></div>, document.body);
}
