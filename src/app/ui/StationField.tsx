import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { onCanvas } from '@core/palette.ts';
import type { NetworkDoc } from '@core/schema.ts';
import { fold, matchScore, pickName, searchKeys } from '@core/text.ts';
import { secondName } from '../lib/format.ts';
import { useDark } from '../lib/prefs.ts';

export interface StationRow { id: string; name: string; second: string | null; keys: string[]; colors: string[]; refs: string[]; open: boolean }
export function useStationRows(net: NetworkDoc | null, lang: string): StationRow[] {
  return useMemo(() => {
    if (!net) return [];
    const at = new Map<string, Map<string, string>>(), line = new Map(net.lines.map((l) => [l.id, l]));
    for (const s of net.services) { const l = line.get(s.lineId); if (l?.status === 'open') for (const x of s.stations) at.set(x, (at.get(x) ?? new Map()).set(l.id, l.color)); }
    return net.stations.filter((s) => at.has(s.id) || s.status !== 'open').map((s) => { const name = pickName(s.names, lang), ls = [...(at.get(s.id) ?? [])]; return { id: s.id, name, second: secondName(s.names, name), keys: searchKeys(s.names, [...s.altNames, ...(s.code ? [s.code] : [])]), colors: [...new Set(ls.map((x) => x[1]))], refs: ls.map((x) => line.get(x[0])!.ref), open: s.status === 'open' && at.has(s.id) }; });
  }, [net, lang]);
}
export function StationField({ rows, value, onChange, label, letter, autoFocus, onSearch }: { rows: StationRow[]; value: string | null; onChange(id: string | null): void; label: string; letter: 'A' | 'B'; autoFocus?: boolean; onSearch?(active: boolean): void }) {
  const id = useId(), dark = useDark(), cur = rows.find((r) => r.id === value), [text, setText] = useState(''), [open, setOpen] = useState(false), [i, setI] = useState(0), input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  useEffect(() => { if (autoFocus) input.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const q = fold(text), fresh = open && q && text !== cur?.name;
  const hits = useMemo(() => (fresh ? rows.map((r) => ({ r, s: matchScore(r.keys, q) })).filter((x) => x.s).sort((a, b) => Number(b.r.open) - Number(a.r.open) || b.s - a.s || b.r.refs.length - a.r.refs.length || a.r.name.localeCompare(b.r.name)).slice(0, 8).map((x) => x.r) : []), [fresh, q, rows]);
  const choose = (r: StationRow) => { if (!r.open) return; setOpen(false); onChange(r.id); input.current?.blur(); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setI((x) => Math.min(hits.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); choose(hits[i]); }
    else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className="stop-field" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); onSearch?.(false); } }}>
      <span className="pin" aria-hidden="true">{letter}</span>
      <input ref={input} type="text" inputMode="search" autoComplete="off" spellCheck={false} role="combobox" aria-label={label} aria-expanded={!!fresh} aria-controls={id} aria-autocomplete="list" aria-activedescendant={hits[i] ? `${id}-${i}` : undefined} placeholder={label} value={open ? text : cur?.name ?? ''}
        onFocus={(e) => { onSearch?.(true); setText(cur?.name ?? ''); setOpen(true); const t = e.target; requestAnimationFrame(() => { if (document.activeElement === t) t.select(); }); }} onChange={(e) => { setText(e.target.value); setOpen(true); setI(0); if (!e.target.value && value) onChange(null); }} onKeyDown={key} />
      {value && <button type="button" className="clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => { onChange(null); setText(''); input.current?.focus(); }}><svg viewBox="0 0 20 20" className="ico" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" /></svg></button>}
      {fresh && <ul id={id} ref={list} role="listbox" aria-label="Stations" className="hits">
        {hits.map((r, k) => <li key={r.id} id={`${id}-${k}`} role="option" aria-selected={k === i} aria-disabled={!r.open} onPointerDown={(e) => { e.preventDefault(); choose(r); }} onPointerEnter={() => setI(k)}>
          <span className="dots">{r.colors.slice(0, 5).map((c) => <i key={c} style={{ background: onCanvas(c, dark) }} />)}</span><span className="hit-name">{r.name}{r.second && <small>{r.second}</small>}</span><span className="hit-lines">{r.open ? r.refs.slice(0, 5).join(', ') : 'Not open'}</span></li>)}
        {!hits.length && <li className="none">No station matches “{text}”. Try another spelling, or the local name.</li>}
      </ul>}
    </div>
  );
}
