import { useEffect, useMemo, useState } from 'react';
import { diff, type Change } from '@core/diff.ts';
import { sync } from '@core/editor/ops.ts';
import { keepDiagram, merge, type Clash } from '@core/merge.ts';
import type { Bundle } from '@core/schema.ts';
import type { Report } from '@core/validate.ts';
import { api } from '../app/lib/api.ts';
import { plural } from '../app/lib/format.ts';
import { Icon } from '../app/ui/bits.tsx';
import { Check, Section } from './fields.tsx';
import { useEditor } from './store.ts';
import { Changes } from './Tabs.tsx';
import { work } from './work.ts';

const GROUPS: [Change['what'], string][] = [['network', 'Network details'], ['line', 'Lines'], ['station', 'Stations'], ['service', 'Services'], ['transfer', 'Transfers'], ['time', 'Running times'], ['diagram', 'Diagram']];
const tally = (l: Change[]) => (['added', 'removed', 'changed'] as const).map((k) => [k, l.filter((c) => c.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ');

/** Shows what a new dataset or an imported file would change, before anything changes. `base` is the version both sides started from. */
export function Review({ title, about, current, incoming, base, contains, onClose }: { title: string; about: string; current: Bundle; incoming: Bundle; base?: Bundle | null; contains?: number; onClose(): void }) {
  const { commit, say, report } = useEditor(), hand = current.layout.nodes.filter((n) => n.pinned).length;
  const [edits, setEdits] = useState(!!base), [drawing, setDrawing] = useState(true), [check, setCheck] = useState<Report | null>(null);
  const plan = useMemo((): { bundle: Bundle; list: Change[]; clashes: Clash[] } | { error: string } => {
    try {
      const m = edits && base ? merge(base, current, incoming) : { bundle: incoming, clashes: [] };
      const bundle = drawing ? keepDiagram(current, m.bundle) : edits && base ? sync(incoming, { ...m.bundle, layout: incoming.layout }) : incoming;
      return { bundle, list: diff(current, bundle), clashes: m.clashes };
    } catch (e) { return { error: (e as Error).message }; }
  }, [base, current, incoming, edits, drawing]);
  useEffect(() => { setCheck(null); if ('error' in plan) return; let on = true; work('validate', plan.bundle).then((r) => { if (on) setCheck(r); }, () => {}); return () => { on = false; }; }, [plan]);
  const had = new Set(report?.issues.map((i) => i.message)), fresh = check?.issues.filter((i) => i.severity !== 'info' && !had.has(i.message)) ?? [];
  const apply = () => { if ('error' in plan) return; commit(title.toLowerCase(), plan.bundle, { sel: null, contains }); say('Applied to your draft. Undo brings the old version back.'); onClose(); };
  return <dialog className="dlg wide" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={onClose} aria-labelledby="rev-h"><h2 id="rev-h">{title}</h2><p>{about}</p>
    <div className="stack">{base && <Check label="Keep the changes made in this editor" value={edits} onChange={setEdits} />}<Check label={`Keep the current diagram${hand ? `, including ${plural(hand, 'symbol')} placed by hand` : ''}`} value={drawing} onChange={setDrawing} /></div>
    {'error' in plan ? <p className="warn" role="alert">These versions cannot be combined: {plan.error}</p> : <>
      <div className="dlg-list">
        {!plan.list.length && <p className="soft">This changes nothing in your draft.</p>}
        {!!fresh.length && <Section title="New problems this would cause" count={fresh.length}><ul className="issues warning">{fresh.slice(0, 60).map((i, k) => <li key={k} className={i.severity}>{i.message}</li>)}</ul></Section>}
        {!!plan.clashes.length && <Section title="Changed on both sides, yours is kept" count={plan.clashes.length}><ul className="changes">{plan.clashes.slice(0, 200).map((c, k) => <li key={k} className="changed"><strong>{c.label}</strong><small>{c.fields.join(', ')}</small></li>)}</ul></Section>}
        {GROUPS.map(([w, t]) => { const l = plan.list.filter((c) => c.what === w); return !!l.length && <Section key={w} title={`${t}: ${tally(l)}`} open={l.length <= 12 && w !== 'time'}><Changes list={l} /></Section>; })}
      </div>
      <p className="soft" role="status">{check ? (check.errors ? `${plural(check.errors, 'problem')} would have to be fixed before publishing.` : 'The result can be published.') : 'Checking the result…'}</p></>}
    <div className="row"><button type="button" className="btn primary" disabled={'error' in plan || !check || (!plan.list.length && contains === undefined)} onClick={apply}><Icon name="check" />Apply to the draft</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div></dialog>;
}

/** Offers a dataset version that is newer than what the draft contains. */
export function DatasetNews({ bundle }: { bundle: Bundle }) {
  const { id, dataset, contains, say } = useEditor(), [open, setOpen] = useState<{ incoming: Bundle; base: Bundle | null } | null>(null), [busy, setBusy] = useState(false);
  if (!dataset || dataset.id <= (contains ?? 0)) return null;
  const day = new Date(dataset.created).toLocaleDateString('en-GB', { dateStyle: 'long' });
  const look = async () => { setBusy(true); try { const get = (r: number) => api<Bundle>(`/admin/networks/${id}/revisions/${r}`), [incoming, base] = await Promise.all([get(dataset.id), contains ? get(contains) : null]); setOpen({ incoming, base }); } catch (e) { say((e as Error).message, true); } setBusy(false); };
  return <><div className="ed-alert calm"><span>The dataset was refreshed on {day}. This network was edited here, so it kept its own version.</span><button type="button" className="btn" disabled={busy} onClick={() => void look()}>{busy ? 'Comparing…' : 'Review the update'}</button></div>
    {open && <Review title="Update from the dataset" about={`Compares your draft with the dataset of ${day}.`} current={bundle} incoming={open.incoming} base={open.base} contains={dataset.id} onClose={() => setOpen(null)} />}</>;
}
