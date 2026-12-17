import { tr } from '../lib/i18n';
/**
 * Nostroma primitives.
 *
 * These wrap the shared layer's own component classes (`ns-*` from
 * src/styles/nostroma/components.css) rather than inventing a parallel set, so the
 * app and the page stay the same system. Anything added here is a documented
 * extension that only uses layer tokens — see src/styles/app.css.
 */
import { createContext, useContext, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type AriaAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx, userError } from '../lib/format';
import { plainFailure } from '../lib/plain-errors';
import { dismissActionError, dismissToast, holdToast, releaseToast, useStore } from '../lib/store';
import { isTopSurface, useSurfaceFocus } from '../lib/focus';
import { measureFrame, placeAnchored } from '../lib/overlay-place';
/* -------------------------------------------------------------------- icon */
export type IconName = 'pause' | 'play' | 'activity' | 'plus' | 'shield' | 'computer'
// Authored for the shell: see docs/design-system-notes.md.
 | 'panel' | 'search' | 'sliders' | 'folder' | 'folder-plus' | 'file' | 'ellipsis' | 'pencil' | 'pin' | 'x' | 'attach' | 'bolt' | 'branch' | 'chat' | 'check' | 'chevron' | 'clock' | 'copy' | 'cpu' | 'disk' | 'download' | 'drawer' | 'eject' | 'error' | 'experts' | 'gauge' | 'gpu' | 'image' | 'info' | 'expand' | 'contract' | 'layers' | 'models' | 'skills' | 'settings-cog' | 'engine' | 'family-qwen' | 'family-qwen-14' | 'model-file' | 'link' | 'memory' | 'mic' | 'moon' | 'new-chat' | 'nono' | 'phone' | 'refresh' | 'send' | 'settings' | 'stop' | 'sun' | 'thermometer' | 'thinking' | 'reasoning' | 'tool' | 'trash' | 'user' | 'warning';
export function Icon({ name, size, className, style, }: {
    name: IconName;
    size?: number;
    className?: string;
    style?: CSSProperties;
}) {
    /* The skills network has an optical variant for the small sizes: at 16 px the
       24-unit rings shrink to two-pixel holes, so the chip and the used-skills
       line take a 16-unit drawing with larger rings and a lighter stroke, as the
       sparkle did before them. A size the stylesheet gives (the sidebar's 19px)
       is not seen here and keeps the 24-unit drawing. */
    const small = name === 'skills' && size !== undefined && size <= 18;
    /* Both drawings ask for the sprite through a URL of their own: the app serves
       the sprite with an hour of cache, and a browser still holding the sprite
       from before this change paints the old mark where it is asked for. */
    const version = name === 'settings-cog' ? '?v=sidebar-5' : name === 'skills' ? '?v=skills-24' : name === 'drawer' ? '?v=drawer-2' : '';
    const href = small ? '/icons/sprite.svg?v=skills-16c#i-skills-16' : `/icons/sprite.svg${version}#i-${name}`;
    return (<svg className={cx('ns-icon', className)} style={{ width: size, height: size, ...style }} aria-hidden="true" focusable="false">
      <use href={href}/>
    </svg>);
}
/* ------------------------------------------------------------------ button */
type BtnProps = AriaAttributes & {
    children?: ReactNode;
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
    size?: 'sm' | 'md' | 'lg';
    icon?: IconName;
    iconRight?: IconName;
    block?: boolean;
    title?: string;
    disabled?: boolean;
    active?: boolean;
    type?: 'button' | 'submit';
    onClick?: () => void;
    className?: string;
};
export function Btn({ children, variant = 'secondary', size = 'md', icon, iconRight, block, title, disabled, active, type = 'button', onClick, className, ...aria }: BtnProps) {
    return (<button {...aria} type={type} title={tr(title)} disabled={disabled} onClick={onClick} className={cx('ns-btn', `ns-btn--${variant}`, size === 'sm' && 'ns-btn--sm', size === 'lg' && 'ns-btn--lg', block && 'ns-btn--block', active && 'ns-btn--active', className)}>
      {tr(icon ? <Icon name={icon}/> : null)}
      {tr(children)}
      {tr(iconRight ? <Icon name={iconRight}/> : null)}
    </button>);
}
export function IconBtn({ name, title, onClick, disabled, active, size = 19, className, }: {
    name: IconName;
    title: string;
    onClick?: () => void;
    disabled?: boolean;
    /** Renders in the pressed state — used by the sidebar's search toggle. */
    active?: boolean;
    size?: number;
    /** A stable hook for layout, so a translated label never has to be a selector. */
    className?: string;
}) {
    return (<button type="button" className={cx('ns-btn ns-btn--icon', active && 'is-on', className)} aria-pressed={active} title={tr(title)} aria-label={tr(title)} onClick={onClick} disabled={disabled}>
      <Icon name={name} size={size}/>
    </button>);
}
/* ------------------------------------------------------------------- panel */
export function Panel({ children, className, pad, }: {
    children: ReactNode;
    className?: string;
    pad?: boolean;
    accent?: boolean;
}) {
    return <section className={cx('ns-card', !pad && 'ns-card--flush', className)}>{tr(children)}</section>;
}
export function PanelHead({ title, sub, right, icon, }: {
    title: ReactNode;
    sub?: ReactNode;
    right?: ReactNode;
    icon?: IconName;
}) {
    return (<header className="ns-card__head">
      {tr(icon ? <Icon name={icon} size={18} className="ns-card__headicon"/> : null)}
      <div className="col" style={{ minWidth: 0, flex: 1 }}>
        {/* A real h3 so the document has an outline below the h2 section heads;
            styled exactly as before. */}
        <h3 className="h4">{tr(title)}</h3>
        {tr(sub ? <div className="small muted">{tr(sub)}</div> : null)}
      </div>
      {tr(right)}
    </header>);
}
/* --------------------------------------------------------------------- bar */
export function Bar({ value, tone = 'accent', size, indeterminate, label = 'Progress', }: {
    value: number;
    tone?: 'accent' | 'info' | 'warn' | 'danger';
    size?: 'sm' | 'lg';
    indeterminate?: boolean;
    label?: string;
}) {
    return (<div className={cx('ns-progress', size === 'sm' && 'ns-progress--sm', size === 'lg' && 'ns-progress--lg', indeterminate && 'ns-progress--indeterminate')} data-tone={tone === 'accent' ? undefined : tone} role="progressbar" aria-label={tr(label)} aria-valuenow={indeterminate ? undefined : Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="ns-progress__bar" style={{ width: `${Math.max(0, Math.min(100, value))}%` }}/>
    </div>);
}
/* ---------------------------------------------------------------- segments */
export function Seg<T extends string>({ value, options, onChange, ariaLabel, panelId, }: {
    value: T;
    /** `title` explains a label that has to stay short to fit the control. */
    options: {
        value: T;
        label: string;
        icon?: IconName;
        title?: string;
        disabled?: boolean;
    }[];
    onChange: (v: T) => void;
    ariaLabel?: string;
    /** Supply the associated panel ID for actual tabs; omit for segmented values. */
    panelId?: string;
}) {
    return (<div className="ns-tabs" role={panelId ? 'tablist' : 'radiogroup'} aria-label={tr(ariaLabel)}>
      {tr(options.map((o) => (<button key={o.value} type="button" role={panelId ? 'tab' : 'radio'} id={panelId ? `${panelId}-tab-${o.value}` : undefined} className="ns-tab" aria-checked={panelId ? undefined : value === o.value} aria-selected={panelId ? value === o.value : undefined} aria-controls={panelId} disabled={o.disabled} tabIndex={value === o.value ? 0 : -1} onKeyDown={e => {
                if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key))
                    return;
                e.preventDefault();
                const available = options.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled);
                const at = available.findIndex(({ item }) => item === o);
                const nextAt = e.key === 'Home' ? 0 : e.key === 'End' ? available.length - 1 : (at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + available.length) % available.length;
                const next = available[nextAt]?.index;
                if (next === undefined)
                    return;
                onChange(options[next].value);
                (e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();
            }} title={tr(o.title)} onClick={() => onChange(o.value)}>
          {tr(o.icon ? <Icon name={o.icon}/> : null)}{tr(o.label)}
        </button>)))}
    </div>);
}
/* ------------------------------------------------------------------- steps */
export interface StepDef {
    n: number;
    label: string;
}
export function Steps({ steps, current }: {
    steps: StepDef[];
    current: number;
}) {
    return (<div className="setup-progress"><p className="steps-current small">{tr("Step ")}{tr(current)}{tr(" of ")}{tr(steps.length)} · {tr(steps.find(s => s.n === current)?.label)}</p><div className="steps" role="list" aria-label={tr("Setup progress")}>
      {tr(steps.map((s) => {
            const state = s.n < current ? 'done' : s.n === current ? 'active' : 'todo';
            return (<div key={s.n} className="step" data-state={state} role="listitem" 
            /* Omitted rather than "false" when not current: the attribute is
               supposed to mark one thing, and a query for it should find one. */
            aria-current={state === 'active' ? 'step' : undefined}>
            <span className="step__n">{tr(s.n)}</span>
            <span>·</span>
            <span>{tr(s.label)}</span>
          </div>);
        }))}
    </div></div>);
}
/* ------------------------------------------------------------------ fields */
const FieldContext = createContext<{
    label: string;
    description?: string;
} | null>(null);
export function Field({ label, hint, impact, children, wide, }: {
    label: ReactNode;
    hint?: ReactNode;
    /** What the current value actually costs. Shown where the choice is made
     *  rather than only in a summary elsewhere on the screen. */
    impact?: ReactNode;
    children: ReactNode;
    wide?: boolean;
}) {
    const id = useId();
    return (<FieldContext.Provider value={{ label: `${id}-label`, description: hint || impact ? `${id}-description` : undefined }}>
    <div className="field" role="group" aria-labelledby={`${id}-label`}>
      <div className="field__main">
        <div className="field__label" id={`${id}-label`}>{tr(label)}</div>
        <div id={`${id}-description`}>
          {tr(hint ? <div className="field__hint">{tr(hint)}</div> : null)}
          {tr(impact ? <div className="field__impact">{tr(impact)}</div> : null)}
        </div>
      </div>
      <div className={cx('field__control', wide && 'field__control--wide')}>{tr(children)}</div>
    </div>
    </FieldContext.Provider>);
}
/**
 * A listbox styled as a Nostroma field.
 *
 * This replaces a native `<select>`, whose popup the OS draws — on macOS a dark
 * system menu with a blue highlight, which shared nothing with the rest of the
 * app. Owning the popup means owning the whole interaction, so this implements
 * the full combobox pattern: focus stays on the trigger with
 * `aria-activedescendant` tracking the highlighted option, and the popup renders
 * through a portal so it can never end up nested inside another glass surface.
 */
export function Select<T extends string>({ value, valueSuffix, options, onChange, ariaLabel, disabled = false, menuSize = 'standard', menuMinWidth, menuWidth, menuClassName, optionIcon, singleLine = false, translateLabels = true, onOpen, }: {
    value: T;
    valueSuffix?: ReactNode;
    /** Keep custom names and font families verbatim. */
    translateLabels?: boolean;
    /** `title` explains a label that has to stay short to fit the control. */
    options: {
        value: T;
        label: string;
        title?: string;
        disabled?: boolean;
    }[];
    onChange: (v: T) => void;
    ariaLabel?: string;
    disabled?: boolean;
    menuSize?: 'standard' | 'comfortable';
    menuMinWidth?: number;
    /** Override popup width while keeping the trigger unchanged. */
    menuWidth?: number;
    menuClassName?: string;
    optionIcon?: (value: T) => IconName;
    singleLine?: boolean;
    /** Called every time the menu opens: a list read from a folder a person can change (wallpapers/) is read again there. */
    onOpen?: () => void;
}) {
    const field = useContext(FieldContext);
    const listId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [placed, setPlaced] = useState<{
        left: number;
        top: number;
        width: number;
        maxHeight: number;
    } | null>(null);
    const [cursor, setCursor] = useState(0);
    const [typed, setTyped] = useState('');
    /* A caller may filter its options while the chosen value stays selected: the button then keeps the label the
       value had, rather than going blank, so filtering a long list never loses the choice. */
    const [shown, setShown] = useState<{
        value: string;
        label: string;
    } | null>(null);
    const current = options.find((o) => o.value === value);
    const optionLabel = (label: string) => translateLabels ? tr(label) : label;
    const currentValue = current ? String(current.value) : null;
    const currentLabel = current ? optionLabel(current.label ?? '') : '';
    useEffect(() => {
        if (currentValue !== null)
            setShown({ value: currentValue, label: currentLabel });
    }, [currentValue, currentLabel]);
    const label = current ? currentLabel : shown?.value === String(value) ? shown.label : '';
    const close = useCallback((refocus = true) => {
        setOpen(false);
        setTyped('');
        if (refocus)
            triggerRef.current?.focus();
    }, []);
    /* Where the list goes, in screen pixels, written in the page's own pixels (lib/overlay-place.ts; the page may be scaled by "Interface size", #4653):
       below its button when the whole list fits there, else above, else the side with more room; as tall as the list needs, and no taller than
       the room (it then scrolls, using all of it). It used to be capped at 320 px whatever the window, and opened upward by a transform that
       sent it off the top of a short window. `measured` is the rendered popup, when there is one. */
    const placeList = useCallback((measured: HTMLElement | null) => {
        const el = triggerRef.current;
        if (!el)
            return null;
        const { scale, viewport } = measureFrame();
        const r = el.getBoundingClientRect();
        const width = Math.min((menuWidth ?? Math.max(r.width / scale, menuMinWidth ?? (menuSize === 'comfortable' ? 340 : 180))) * scale, viewport.width - 24);
        const natural = measured
            ? measured.scrollHeight * scale + (measured.getBoundingClientRect().height - measured.clientHeight * scale)
            : (options.length * (menuSize === 'comfortable' ? 52 : 38) + 12) * scale;
        const p = placeAnchored({ anchor: r, size: { width, height: natural }, viewport, scale, gapBelow: 6, gapAbove: 6 });
        return { left: p.left, top: p.top, width: width / scale, maxHeight: p.maxHeight };
    }, [options.length, menuSize, menuMinWidth, menuWidth]);
    const openMenu = useCallback(() => {
        const next = placeList(null);
        if (!next)
            return;
        setPlaced(next);
        setCursor(Math.max(0, options.findIndex((o) => o.value === value)));
        setOpen(true);
        onOpen?.();
    }, [options, value, placeList, onOpen]);
    // Once the list is on the screen its real height is known: place it again with that.
    useLayoutEffect(() => {
        if (!open)
            return;
        const next = placeList(popupRef.current);
        if (next)
            setPlaced(next);
    }, [open, placeList]);
    // The popup is fixed-positioned, so it has to follow its trigger.
    useEffect(() => {
        if (!open)
            return undefined;
        const reposition = () => {
            const next = placeList(popupRef.current);
            if (next)
                setPlaced(next);
        };
        const onDocDown = (e: PointerEvent) => {
            if (!triggerRef.current?.contains(e.target as Node) && !popupRef.current?.contains(e.target as Node))
                close(false);
        };
        window.addEventListener('scroll', reposition, true);
        window.addEventListener('resize', reposition);
        document.addEventListener('pointerdown', onDocDown, true);
        return () => {
            window.removeEventListener('scroll', reposition, true);
            window.removeEventListener('resize', reposition);
            document.removeEventListener('pointerdown', onDocDown, true);
        };
    }, [open, close, placeList]);
    useEffect(() => {
        if (open)
            document.getElementById(`${listId}-${cursor}`)?.scrollIntoView({ block: 'nearest' });
    }, [open, cursor, listId]);
    function onKeyDown(e: React.KeyboardEvent) {
        if (!open) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openMenu();
            }
            return;
        }
        switch (e.key) {
            case 'Escape':
                e.preventDefault();
                e.stopPropagation();
                close();
                break;
            case 'ArrowDown':
                e.preventDefault();
                setCursor((c) => (c + 1) % options.length);
                break;
            case 'ArrowUp':
                e.preventDefault();
                setCursor((c) => (c - 1 + options.length) % options.length);
                break;
            case 'Home':
                e.preventDefault();
                setCursor(0);
                break;
            case 'End':
                e.preventDefault();
                setCursor(options.length - 1);
                break;
            case 'Enter':
            case ' ':
                e.preventDefault();
                if (!options[cursor].disabled)
                    onChange(options[cursor].value);
                close();
                break;
            case 'Tab':
                close(false);
                break;
            default: {
                // Typeahead: consecutive letters narrow the match, as a native select does.
                if (e.key.length !== 1 || !/\S/.test(e.key))
                    return;
                const next = typed + e.key.toLowerCase();
                const from = next.length === 1 ? cursor + 1 : cursor;
                const ordered = [...options.slice(from), ...options.slice(0, from)];
                const hit = ordered.find((o) => optionLabel(o.label).toLowerCase().startsWith(next));
                const restart = !hit && next.length > 1 ? options.find((o) => optionLabel(o.label).toLowerCase().startsWith(e.key.toLowerCase())) : null;
                const target = hit ?? restart;
                setTyped(restart ? e.key.toLowerCase() : next);
                if (target)
                    setCursor(options.indexOf(target));
            }
        }
    }
    return (<>
      <button ref={triggerRef} type="button" className="ns-input select select__trigger" role="combobox" disabled={disabled} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined} aria-label={tr(ariaLabel)} aria-labelledby={ariaLabel ? undefined : field?.label} aria-describedby={field?.description} aria-activedescendant={open ? `${listId}-${cursor}` : undefined} onClick={() => (open ? close() : openMenu())} onKeyDown={onKeyDown}>
        <span className="select__value">{valueSuffix ? <><span>{label}</span>{valueSuffix}</> : label}</span>
        <Icon name="chevron" size={16}/>
      </button>
      {tr(open && placed
            ? createPortal(<div ref={popupRef} id={listId} className={cx('select__pop', menuSize === 'comfortable' && 'select__pop--comfortable', singleLine && 'select__pop--single-line', menuClassName)} role="listbox" aria-label={tr(ariaLabel)} style={{ left: placed.left, top: placed.top, width: placed.width, maxHeight: placed.maxHeight, zIndex: triggerRef.current?.closest('[role="dialog"]') ? 'var(--layer-dialog-popover)' : 'var(--layer-popover)' }}>
              {tr(options.map((o, i) => (<div key={o.value} id={`${listId}-${i}`} role="option" data-value={o.value} aria-selected={o.value === value} aria-disabled={o.disabled || undefined} tabIndex={-1} className="select__opt" data-active={i === cursor || undefined} onMouseEnter={() => setCursor(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => {
                        if (o.disabled)
                            return;
                        onChange(o.value);
                        close();
                    }}>
                  {tr(optionIcon ? <span className="select__option-icon"><Icon name={optionIcon(o.value)} size={20}/></span> : <span className="select__tick">{tr(o.value === value ? <Icon name="check" size={14}/> : null)}</span>)}
                  <span className="select__option-label" title={o.title ? tr(o.title) : singleLine ? optionLabel(o.label) : undefined}>{optionLabel(o.label)}</span>
                  {tr(optionIcon && o.value === value ? <Icon name="check" size={15} className="select__option-check"/> : null)}
                </div>)))}
            </div>, document.body)
            : null)}
    </>);
}
/** One modal surface for confirmations and narrow-screen inspectors. */
export function Dialog({ open, title, onClose, children, actions, headerActions, compact = false, sheet = false, wide = false, hideTitle = false, className, noClose = false }: {
    open: boolean;
    title: ReactNode;
    onClose: () => void;
    children: ReactNode;
    actions?: ReactNode;
    headerActions?: ReactNode;
    compact?: boolean;
    sheet?: boolean;
    wide?: boolean;
    hideTitle?: boolean;
    className?: string;
    /** No close button: the person must use the dialog's own buttons (a move that is running). */
    noClose?: boolean;
}) {
    const ref = useRef<HTMLElement>(null);
    const id = useId();
    useSurfaceFocus(open, ref);
    useEffect(() => {
        if (!open)
            return;
        const close = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented && isTopSurface(ref.current)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                onClose();
            }
        };
        document.addEventListener('keydown', close);
        return () => document.removeEventListener('keydown', close);
    }, [open, onClose]);
    if (!open)
        return null;
    return createPortal(<div className="dialog-layer">
    <div className="dialog-scrim" onClick={onClose} aria-hidden="true"/>
    <div className="dialog-plate">
    <section ref={ref} className={cx(`${sheet ? 'dialog-surface dialog-surface--sheet' : 'dialog-surface'}${wide ? ' dialog-surface--wide' : ''}${compact ? ' dialog-surface--compact' : ''}`, className)} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
      <header className="dialog-head"><h2 className={hideTitle ? 'sr-only' : 'h3'} id={id}>{tr(title)}</h2><div className="dialog-head__actions">{tr(headerActions)}{noClose ? null : <IconBtn name="x" title={typeof title === 'string' ? tr("Close {0}", [title]) : tr("Close")} onClick={onClose}/>}</div></header>
      <div className="dialog-body">{tr(children)}</div>
      {tr(actions ? <footer className="dialog-actions">{tr(actions)}</footer> : null)}
    </section>
    </div>
  </div>, document.body);
}
/* ------------------------------------------------------------------- empty */
export function Empty({ icon = 'info', title, body, action, }: {
    icon?: IconName;
    title: string;
    body?: ReactNode;
    action?: ReactNode;
}) {
    return (<div className="empty">
      <span className="empty__icon">
        <Icon name={icon} size={22}/>
      </span>
      <div className="empty__title">{tr(title)}</div>
      {tr(body ? (<div className="small muted" style={{ maxWidth: 460 }}>
          {tr(body)}
        </div>) : null)}
      {tr(action ? <div style={{ marginTop: 6 }}>{tr(action)}</div> : null)}
    </div>);
}
/* ------------------------------------------------------- failed actions ---
   One component for every failure a screen needs to report. The rule this
   encodes (plan 14): wherever a failure is reported, the surface that failed
   offers the retry — a toast may summarise but must not be the only record.
   Kept here so the treatment lands once rather than once per screen. */
export function ActionError() {
    const actionError = useStore((s) => s.actionError);
    if (!actionError)
        return null;
    return <div className="verror row row--between"><ErrorNotice message={`${actionError.label}: ${userError(actionError.message)}`} onRetry={() => actionError.retry()}/><Btn variant="ghost" size="sm" onClick={() => dismissActionError()}>{tr("Dismiss")}</Btn></div>;
}
/* ------------------------------------------------------------------ toasts */
export function Toasts() {
    const active = useStore((s) => s.toasts[0]);
    const history = useStore((s) => s.toastHistory);
    const iconFor = { success: 'check', info: 'info', warn: 'warning', error: 'error' } as const;
    /* The live region lives in the page before a notice lands, and stays there with nothing in it: several screen readers
       do not announce a region that is inserted together with its text, so the undo would appear on screen and say nothing.
       `aria-relevant="additions"` keeps a notice leaving from being read as a change of the text already announced.
       Only the first notice in the queue is drawn; the history sits outside the live region so a notice moving into it
       is not announced a second time. */
    return (<div className="ns-toasts">
      <div className="ns-toast-live" aria-live="polite" aria-relevant="additions" aria-atomic="false">
        {tr(active ? (<div key={active.id} className="ns-toast ns-toast--toned" data-tone={active.tone} data-leaving={active.leaving || undefined} onMouseEnter={() => holdToast(active.id)} onMouseLeave={() => releaseToast(active.id)} onFocusCapture={() => holdToast(active.id)} onBlurCapture={() => releaseToast(active.id)} onTouchStart={() => holdToast(active.id)} onTouchEnd={() => releaseToast(active.id)}>
            <span className="ns-toast__icon">
              <Icon name={iconFor[active.tone]} size={20}/>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="ns-toast__title">{tr(active.title)}</div>
              {tr(active.body ? <div className="ns-toast__body">{tr(active.body)}</div> : null)}
              {tr(active.action ? <button type="button" className="ns-btn ns-btn--sm" style={{ marginTop: 8 }} onClick={active.action.run}>{tr(active.action.label)}</button> : null)}
            </div>
            <button type="button" className="ns-btn ns-btn--icon ns-btn--sm" onClick={() => dismissToast(active.id)} aria-label={tr("Dismiss")}>
              <Icon name="chevron" size={15} style={{ transform: 'rotate(90deg)' }}/>
            </button>
          </div>) : null)}
      </div>
      {history.length ? (<details className="ns-toast-history">
        <summary className="ns-btn ns-btn--sm ns-btn--ghost ns-toast-history__toggle">
          <Icon name="clock" size={15}/>
          <span>{tr("History")}</span>
          <span className="ns-toast-history__count" aria-hidden="true">{history.length}</span>
        </summary>
        <div className="ns-toast-history__panel">
          <ol className="ns-toast-history__list">
            {tr(history.map((h) => (<li key={h.id} className="ns-toast-history__item" data-tone={h.tone}>
              <span className="ns-toast-history__icon">
                <Icon name={iconFor[h.tone]} size={16}/>
              </span>
              <div className="ns-toast-history__copy">
                <div className="ns-toast-history__title">{tr(h.title)}</div>
                {tr(h.body ? <div className="ns-toast-history__body">{tr(h.body)}</div> : null)}
              </div>
            </li>)))}
          </ol>
        </div>
      </details>) : null}
    </div>);
}
/* ------------------------------------------------------------------ metric */
/**
 * A metric tile: the layer's `.ns-metric` inside a card, which is how the design
 * reference lays out every number in the app.
 */
export function Metric({ label, value, unit, sub, icon, spark, compact, children, }: {
    label: string;
    value: ReactNode;
    unit?: string;
    sub?: ReactNode;
    icon?: IconName;
    spark?: ReactNode;
    /** Text values read better a step down from the layer's 32px stat size. */
    compact?: boolean;
    children?: ReactNode;
}) {
    return (<section className="ns-card">
      <div className="ns-metric">
        <div className="ns-metric__label">
          {tr(icon ? <Icon name={icon} size={18}/> : null)}
          {tr(label)}
        </div>
        <div className={cx('ns-metric__value', compact && 'ns-metric__value--text')}>
          {tr(value)}
          {tr(unit ? <span className="ns-metric__unit">{tr(unit)}</span> : null)}
        </div>
        {tr(sub ? <div className="spec__sub">{tr(sub)}</div> : null)}
        {tr(children)}
        {tr(spark ? <div className="ns-metric__spark">{tr(spark)}</div> : null)}
      </div>
    </section>);
}
/** A row of metric tiles. */
export function MetricGrid({ children, min = 200 }: {
    children: ReactNode;
    min?: number;
}) {
    return (<div className="metricgrid" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))` }}>
      {tr(children)}
    </div>);
}
/** Shared, announced error with a cause and a concrete recovery action. */
export function ErrorNotice({ message, next, action, onRetry, detail, secondary, children }: {
    message: string;
    next?: string;
    action?: string;
    onRetry?: () => void;
    detail?: string;
    /** Extra content inside the notice, such as the files a partial restore already changed. */
    children?: ReactNode;
    /** A second way out, beside the first (a context error offers two). */
    secondary?: { label: string; onClick: () => void };
}) {
    // A known failure is shown as a sentence and a next step; the original text stays under Details for experts.
    const plain = plainFailure(message);
    const known = plain.kind !== 'plain';
    const nextStep = known ? (plain.next ? tr(plain.next) : next) : next;
    const raw = detail ?? (known ? plain.detail : undefined);
    // An unrecognised failure still goes through plainFailure: it peels an
    // `{"error":"…"}` body down to the sentence, where userError only capitalised
    // the JSON and showed an object to the person.
    return <div className="error-notice" role="alert"><Icon name="error" size={18}/><div><strong>{tr(plain.message)}</strong>{tr(nextStep ? <p>{tr(nextStep)}</p> : null)}{tr(raw ? <details className="error-detail"><summary className="small">{tr("Details")}</summary><pre className="small muted">{raw}</pre></details> : null)}{children}</div>{tr(onRetry ? (secondary ? <div className="row"><Btn size="sm" onClick={onRetry}>{tr(action ?? 'Try again')}</Btn><Btn size="sm" variant="ghost" onClick={secondary.onClick}>{tr(secondary.label)}</Btn></div> : <Btn size="sm" onClick={onRetry}>{tr(action ?? 'Try again')}</Btn>) : null)}</div>;
}
export function PreviewBadge() { const demo = useStore(s => s.library?.mode === 'simulated'); return demo ? <span className="preview-badge">{tr("Preview build")}</span> : null; }
