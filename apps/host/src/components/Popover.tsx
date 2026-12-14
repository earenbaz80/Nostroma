import { tr } from '../lib/i18n';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconBtn } from './ui';
import { measureFrame, placePopover, snapToScreenGrid, watchDensity } from '../lib/overlay-place';
/** Anchored, non-modal surface. Focus and dismissal stay with its own trigger. */
export function Popover({ anchor, title, detail, onClose, children, above = false, width = 360, align = 'start' }: {
    anchor: HTMLElement | null;
    title: string;
    /** A short line to the right of the title, on the same row (the Subagents list puts its counts here). */
    detail?: ReactNode;
    onClose: () => void;
    children: ReactNode;
    above?: boolean;
    width?: number;
    /** 'start' (the default) keeps the left edge on the anchor; 'end' tries the left, clear of the row's controls, and the side with room wins in a narrow window. */
    align?: 'start' | 'end';
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState({ left: 12, top: 12 });
    const [maxWidth, setMaxWidth] = useState<number | string>('calc(100vw - 24px)');
    useLayoutEffect(() => {
        // The numbers from the anchor are visual pixels and the numbers written on the panel are the page's own: they differ when the page is scaled (#4653).
        const place = () => {
            const { scale, viewport } = measureFrame();
            const r = anchor?.getBoundingClientRect();
            const h = (ref.current?.offsetHeight ?? 200) * scale;
            const beside = placePopover({ anchor: r ?? { left: 12, top: 12, right: 12, bottom: 12 }, size: { width: width * scale, height: h }, viewport, scale, align });
            const y = above ? (r?.top ?? h) - h - 10 : (r?.bottom ?? 12) + 8;
            // Whole screen pixels, as the menu does: a panel half a pixel off spreads its 1px edge over two (see snapToScreenGrid).
            setPosition(snapToScreenGrid({ left: beside.left, top: Math.max(12, Math.min(y, viewport.height - h - 12)) / scale }, scale, window.devicePixelRatio || 1));
            setMaxWidth(beside.maxWidth);
        };
        place();
        // A window that moves to another screen may keep its CSS position between two screen pixels: place again (lib/overlay-place.ts).
        const stopDensity = watchDensity(place);
        ref.current?.focus({ preventScroll: true });
        const outside = (e: PointerEvent) => {
            if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node))
                onClose();
        };
        const resize = new ResizeObserver(place);
        if (ref.current)
            resize.observe(ref.current);
        document.addEventListener('pointerdown', outside);
        window.addEventListener('resize', place);
        return () => { resize.disconnect(); stopDensity(); document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', place); };
    }, [anchor, width, above, align]);
    function close() { onClose(); anchor?.focus({ preventScroll: true }); }
    return createPortal(<div ref={ref} role="dialog" aria-label={tr(title)} tabIndex={-1} className="telepop anchored-popover" style={{ ...position, zIndex: anchor?.closest('[role="dialog"]') ? 'var(--layer-dialog-popover)' : 'var(--layer-popover)', width, maxWidth }} onKeyDown={e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        }}><div className="telepop__head"><strong>{tr(title)}</strong>{detail ? <span className="telepop__detail">{detail}</span> : null}<IconBtn name="x" title={tr("Close {0}", [tr(title)])} onClick={close}/></div>{tr(children)}</div>, document.body);
}
