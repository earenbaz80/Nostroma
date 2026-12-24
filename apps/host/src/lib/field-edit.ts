import { copyText } from './clipboard';

/** Text-editing actions a context menu runs on a text box (the message box): each edits through the same value the box shows. */
export type FieldEdit = 'cut' | 'copy' | 'paste' | 'selectAll';

export interface FieldSelection { start: number; end: number; text: string }

/** What is selected in a text box right now. */
export function fieldSelection(el: HTMLTextAreaElement | HTMLInputElement): FieldSelection {
    const start = el.selectionStart ?? 0, end = el.selectionEnd ?? 0;
    return { start, end, text: el.value.slice(start, end) };
}

/**
 * Runs one editing action on `el` and reports the new value through `onChange`. Returns false when there was nothing to
 * do (or the window would not hand over the clipboard for a paste): a copy with no selection, a paste that failed.
 */
export async function runFieldEdit(el: HTMLTextAreaElement | HTMLInputElement, action: FieldEdit, onChange: (value: string) => void): Promise<boolean> {
    const value = el.value;
    const { start, end, text } = fieldSelection(el);
    const restore = (caret: number) => requestAnimationFrame(() => {
        el.focus();
        try { el.setSelectionRange(caret, caret); } catch { /* not a text box with a caret */ }
    });
    if (action === 'selectAll') {
        el.focus();
        el.select();
        return true;
    }
    if (action === 'copy' || action === 'cut') {
        if (start === end) return false;
        // The shared copy: the browser clipboard first, then the older copy command; a failure says so, a success is silent here (the menu closes).
        const ok = await copyText(text, '', { toast: (tone, title, body) => { if (tone !== 'success') void import('./store').then(({ pushToast }) => pushToast(tone, title, body)); } });
        if (action === 'copy' || !ok) return ok;
        onChange(value.slice(0, start) + value.slice(end));
        restore(start);
        return true;
    }
    // paste: the clipboard first, then the browser's own paste command (it carries this click's gesture) when the window withholds it.
    let pasted: string | null = null;
    try { pasted = await navigator.clipboard.readText(); }
    catch { pasted = null; }
    if (pasted === null) {
        try { el.focus(); el.setSelectionRange(start, end); if (document.execCommand('paste')) return true; }
        catch { /* reported below */ }
        return false;
    }
    if (!pasted) return true;
    onChange(value.slice(0, start) + pasted + value.slice(end));
    restore(start + pasted.length);
    return true;
}
