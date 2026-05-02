/**
 * Inline-form panel surfacing the one-shot Shopify mutations the backend has
 * wired but that don't fit the "run a workflow" model of the Operate tiles.
 * Each form posts directly to its corresponding /api/shopify/... route.
 */
import { useState } from 'react';
import { Tag, Globe, Package, Loader2, CheckCircle2, AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';
import { wapi } from '../webops-api';

type RunState = 'idle' | 'submitting' | 'ok' | 'error';

interface Props {
  brand: string;
}

export default function MutationActions({ brand }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="bg-white border border-cream-border rounded overflow-hidden mt-6">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-3 border-b border-cream-border bg-cream/40 text-left hover:bg-cream-dark/40 transition-colors"
      >
        <div className="flex items-start gap-3">
          {open ? <ChevronDown size={14} className="text-editorial-muted mt-0.5 shrink-0" /> : <ChevronRight size={14} className="text-editorial-muted mt-0.5 shrink-0" />}
          <div>
            <h3 className="text-sm font-semibold text-navy">Advanced admin tools</h3>
            <p className="text-2xs text-editorial-muted mt-0.5">
              One-shot Shopify mutations for exceptions and testing. These are not normal content workflows and usually require IDs or commerce context on the {brand} app install.
            </p>
          </div>
        </div>
      </button>
      {open && (
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-cream-border">
          <DiscountForm brand={brand} />
          <PriceListForm brand={brand} />
          <VariantTitleForm brand={brand} />
        </div>
      )}
    </div>
  );
}

function StatusLine({ state, message }: { state: RunState; message: string | null }) {
  if (state === 'idle') return null;
  if (state === 'submitting') {
    return (
      <div className="text-2xs text-editorial-muted flex items-center gap-1.5">
        <Loader2 size={10} className="animate-spin" /> submitting…
      </div>
    );
  }
  if (state === 'ok') {
    return (
      <div className="text-2xs text-emerald-700 flex items-center gap-1.5">
        <CheckCircle2 size={10} /> {message ?? 'created'}
      </div>
    );
  }
  return (
    <div className="text-2xs text-red-600 flex items-start gap-1.5">
      <AlertCircle size={10} className="mt-0.5 shrink-0" /> <span>{message ?? 'failed'}</span>
    </div>
  );
}

// ─── Discount ──────────────────────────────────────────────────────────────

function DiscountForm({ brand }: { brand: string }) {
  const [title, setTitle] = useState('Test Auto Discount');
  const [percent, setPercent] = useState('15');
  const [minSubtotal, setMinSubtotal] = useState('499');
  const [state, setState] = useState<RunState>('idle');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setState('submitting');
    setMsg(null);
    try {
      const startsAt = new Date().toISOString();
      const r: any = await wapi('/api/shopify/discount/automatic-basic/create', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          startsAt,
          customerGets: { value: { percentage: Number(percent) / 100 }, items: { all: true } },
          combinesWith: { orderDiscounts: false, productDiscounts: false, shippingDiscounts: false },
          minimumRequirement: minSubtotal ? { subtotal: { greaterThanOrEqualToSubtotal: minSubtotal } } : null,
        }),
      });
      const errs = r?.discountAutomaticBasicCreate?.userErrors ?? [];
      if (errs.length) {
        setState('error');
        setMsg(errs.map((e: any) => e.message).join('; '));
      } else {
        const id = r?.discountAutomaticBasicCreate?.automaticDiscountNode?.id ?? '';
        setState('ok');
        setMsg(`created ${id.slice(-12)}`);
      }
    } catch (e: any) {
      setState('error');
      setMsg(e?.message || 'request failed');
    }
  };

  return (
    <div className="p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Tag size={13} className="text-rust" />
        <h4 className="text-xs font-semibold text-navy">Automatic Discount</h4>
      </div>
      <p className="text-2xs text-editorial-muted leading-relaxed mb-1">
        Cart-level % off, no code. Compatible with agentic checkouts.
      </p>
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title"
        className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <div className="flex gap-2">
        <input value={percent} onChange={e => setPercent(e.target.value)} placeholder="%"
          className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none w-16" />
        <input value={minSubtotal} onChange={e => setMinSubtotal(e.target.value)} placeholder="Min ₹"
          className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none flex-1" />
      </div>
      <button onClick={submit} disabled={state === 'submitting' || !title.trim() || !percent.trim()}
        className="btn-primary text-xs disabled:opacity-40 disabled:cursor-not-allowed">
        Create discount
      </button>
      <StatusLine state={state} message={msg} />
    </div>
  );
}

// ─── Price list / market ───────────────────────────────────────────────────

function PriceListForm({ brand }: { brand: string }) {
  const [name, setName] = useState('IN Price List');
  const [currency, setCurrency] = useState('INR');
  const [adjType, setAdjType] = useState('PERCENTAGE_DECREASE');
  const [adjValue, setAdjValue] = useState('10');
  const [state, setState] = useState<RunState>('idle');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setState('submitting');
    setMsg(null);
    try {
      const r: any = await wapi('/api/shopify/price-list/create', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          currency: currency.trim().toUpperCase(),
          parent: { adjustment: { type: adjType, value: Number(adjValue) } },
        }),
      });
      const errs = r?.priceListCreate?.userErrors ?? [];
      if (errs.length) {
        setState('error');
        setMsg(errs.map((e: any) => e.message).join('; '));
      } else {
        const id = r?.priceListCreate?.priceList?.id ?? '';
        setState('ok');
        setMsg(`created ${id.slice(-12)}`);
      }
    } catch (e: any) {
      setState('error');
      setMsg(e?.message || 'request failed');
    }
  };

  return (
    <div className="p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Globe size={13} className="text-rust" />
        <h4 className="text-xs font-semibold text-navy">Market Price List</h4>
      </div>
      <p className="text-2xs text-editorial-muted leading-relaxed mb-1">
        Multi-currency / per-market pricing. Currency + parent adjustment.
      </p>
      <input value={name} onChange={e => setName(e.target.value)} placeholder="Name"
        className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <div className="flex gap-2">
        <input value={currency} onChange={e => setCurrency(e.target.value)} placeholder="INR / USD / GBP"
          className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none w-24 uppercase" />
        <select value={adjType} onChange={e => setAdjType(e.target.value)}
          className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none flex-1">
          <option value="PERCENTAGE_DECREASE">% decrease</option>
          <option value="PERCENTAGE_INCREASE">% increase</option>
          <option value="FIXED_AMOUNT">fixed amount</option>
        </select>
      </div>
      <input value={adjValue} onChange={e => setAdjValue(e.target.value)} placeholder="Value"
        className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <button onClick={submit} disabled={state === 'submitting' || !name.trim() || !currency.trim()}
        className="btn-primary text-xs disabled:opacity-40 disabled:cursor-not-allowed">
        Create price list
      </button>
      <StatusLine state={state} message={msg} />
    </div>
  );
}

// ─── Variant title ─────────────────────────────────────────────────────────

function VariantTitleForm({ brand }: { brand: string }) {
  const [productId, setProductId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [state, setState] = useState<RunState>('idle');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setState('submitting');
    setMsg(null);
    try {
      const r: any = await wapi('/api/shopify/variants/bulk-update', {
        method: 'POST',
        body: JSON.stringify({
          productId: productId.trim(),
          variants: [{ id: variantId.trim(), title: newTitle.trim() }],
        }),
      });
      const errs = r?.productVariantsBulkUpdate?.userErrors ?? [];
      if (errs.length) {
        setState('error');
        setMsg(errs.map((e: any) => e.message).join('; '));
      } else {
        setState('ok');
        setMsg(`updated`);
      }
    } catch (e: any) {
      setState('error');
      setMsg(e?.message || 'request failed');
    }
  };

  return (
    <div className="p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Package size={13} className="text-rust" />
        <h4 className="text-xs font-semibold text-navy">Variant Title</h4>
      </div>
      <p className="text-2xs text-editorial-muted leading-relaxed mb-1">
        Quick rename — replace "Default Title" with descriptive text.
      </p>
      <input value={productId} onChange={e => setProductId(e.target.value)} placeholder="gid://shopify/Product/..."
        className="text-xs font-mono px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <input value={variantId} onChange={e => setVariantId(e.target.value)} placeholder="gid://shopify/ProductVariant/..."
        className="text-xs font-mono px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <input value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder='New title (e.g. "50g")'
        className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none" />
      <button onClick={submit} disabled={state === 'submitting' || !productId.trim() || !variantId.trim() || !newTitle.trim()}
        className="btn-primary text-xs disabled:opacity-40 disabled:cursor-not-allowed">
        Update variant
      </button>
      <StatusLine state={state} message={msg} />
    </div>
  );
}
