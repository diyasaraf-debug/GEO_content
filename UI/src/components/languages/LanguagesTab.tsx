import { useEffect, useMemo, useState } from 'react';
import { Languages as LanguagesIcon, Plus, Trash2, Edit3, X, Save, AlertCircle } from 'lucide-react';
import {
  fetchLanguages,
  createLanguage,
  updateLanguage,
  deleteLanguage,
} from '../../lib/api';
import type { Language } from '../../types';

// ---------------------------------------------------------------------------
// Languages tab — drives which translations the cron generates.
// FAQ + Blog toggle independently per language. Seed rows can be edited and
// toggled; only manually-added rows can be deleted.
// ---------------------------------------------------------------------------

export default function LanguagesTab() {
  const [rows, setRows] = useState<Language[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Language | null>(null);
  const [adding, setAdding] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setRows(await fetchLanguages());
    } catch (e: any) {
      setError(e?.message ?? 'failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const counts = useMemo(() => ({
    total: rows.length,
    faq: rows.filter(r => r.enabled_faq).length,
    blog: rows.filter(r => r.enabled_blog).length,
    seeded: rows.filter(r => r.is_seed).length,
    manual: rows.filter(r => !r.is_seed).length,
  }), [rows]);

  async function toggle(lang: Language, surface: 'faq' | 'blog', next: boolean) {
    try {
      const body = surface === 'faq' ? { enabled_faq: next } : { enabled_blog: next };
      const updated = await updateLanguage(lang.code, body);
      setRows(rs => rs.map(r => r.code === lang.code ? updated : r));
    } catch (e: any) {
      setError(e?.message ?? 'toggle failed');
    }
  }

  async function remove(lang: Language) {
    if (lang.is_seed) {
      setError(`Cannot delete seed language "${lang.name}". Disable both surfaces instead.`);
      return;
    }
    if (!confirm(`Delete "${lang.name}"? This cannot be undone.`)) return;
    try {
      await deleteLanguage(lang.code);
      setRows(rs => rs.filter(r => r.code !== lang.code));
    } catch (e: any) {
      setError(e?.message ?? 'delete failed');
    }
  }

  return (
    <div className="px-8 py-6 max-w-6xl">
      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <LanguagesIcon size={18} className="text-rust" />
            <h2 className="text-base font-semibold text-navy">Languages</h2>
          </div>
          <p className="text-sm text-editorial-muted max-w-2xl">
            Toggle which languages the cron generates content in. FAQ answers and blog posts
            are controlled independently. English is the source — every other language is
            translated from it.
          </p>
        </div>
        <button
          onClick={() => setAdding(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-navy text-cream text-sm rounded hover:bg-navy/90"
        >
          <Plus size={14} /> Add Language
        </button>
      </div>

      {/* Stats strip */}
      <div className="flex gap-6 mb-5 pb-4 border-b border-cream-border text-sm">
        <Stat label="Total" value={counts.total} />
        <Stat label="FAQ enabled" value={counts.faq} />
        <Stat label="Blog enabled" value={counts.blog} />
        <Stat label="Seeded" value={counts.seeded} />
        <Stat label="Manual" value={counts.manual} />
      </div>

      {error && (
        <div className="flex items-start gap-2 mb-4 px-3 py-2 bg-rust/10 border border-rust/30 rounded text-sm text-rust">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} className="text-rust/70 hover:text-rust"><X size={14} /></button>
        </div>
      )}

      {/* Table */}
      {loading ? (
        <div className="text-sm text-editorial-muted py-12 text-center">Loading…</div>
      ) : (
        <div className="border border-cream-border rounded overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-cream-dark text-2xs uppercase tracking-wider text-editorial-muted">
              <tr>
                <th className="text-left px-3 py-2 w-20">Code</th>
                <th className="text-left px-3 py-2 w-40">Name</th>
                <th className="text-left px-3 py-2">Locale hint</th>
                <th className="text-center px-3 py-2 w-20">FAQ</th>
                <th className="text-center px-3 py-2 w-20">Blog</th>
                <th className="text-center px-3 py-2 w-16">Source</th>
                <th className="text-center px-3 py-2 w-24">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.code} className="border-t border-cream-border hover:bg-cream-dark/30">
                  <td className="px-3 py-2 font-mono text-2xs text-navy">{r.code}</td>
                  <td className="px-3 py-2 font-medium text-navy">{r.name}</td>
                  <td className="px-3 py-2 text-editorial-muted text-xs max-w-md truncate" title={r.locale_hint}>
                    {r.locale_hint}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <Toggle on={!!r.enabled_faq} onChange={v => toggle(r, 'faq', v)} />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <Toggle on={!!r.enabled_blog} onChange={v => toggle(r, 'blog', v)} />
                  </td>
                  <td className="px-3 py-2 text-center">
                    {r.is_seed ? (
                      <span className="text-2xs text-editorial-muted/70">seed</span>
                    ) : (
                      <span className="text-2xs text-rust">manual</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => setEditing(r)}
                        className="p-1 hover:bg-cream-border rounded"
                        title="Edit"
                      >
                        <Edit3 size={12} className="text-editorial-muted" />
                      </button>
                      <button
                        onClick={() => remove(r)}
                        disabled={!!r.is_seed}
                        className="p-1 hover:bg-rust/10 rounded disabled:opacity-30 disabled:cursor-not-allowed"
                        title={r.is_seed ? 'Seed languages cannot be deleted' : 'Delete'}
                      >
                        <Trash2 size={12} className="text-rust" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(editing || adding) && (
        <LanguageModal
          initial={editing}
          onClose={() => { setEditing(null); setAdding(false); }}
          onSaved={(saved) => {
            setRows(rs => {
              const exists = rs.find(r => r.code === saved.code);
              return exists
                ? rs.map(r => r.code === saved.code ? saved : r)
                : [...rs, saved];
            });
            setEditing(null);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider">{label}</div>
      <div className="text-navy font-semibold">{value}</div>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
        on ? 'bg-navy' : 'bg-cream-border'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-cream transition-transform ${
          on ? 'translate-x-5' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

function LanguageModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: Language | null;
  onClose: () => void;
  onSaved: (lang: Language) => void;
}) {
  const isEdit = !!initial;
  const [code, setCode] = useState(initial?.code ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [localeHint, setLocaleHint] = useState(initial?.locale_hint ?? '');
  const [enabledFaq, setEnabledFaq] = useState(!!initial?.enabled_faq);
  const [enabledBlog, setEnabledBlog] = useState(!!initial?.enabled_blog);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    if (!code.trim() || !name.trim() || !localeHint.trim()) {
      setErr('code, name, and locale hint are all required');
      return;
    }
    setSaving(true);
    try {
      const saved = isEdit
        ? await updateLanguage(initial!.code, { name, locale_hint: localeHint, enabled_faq: enabledFaq, enabled_blog: enabledBlog })
        : await createLanguage({ code: code.trim().toLowerCase(), name, locale_hint: localeHint, enabled_faq: enabledFaq, enabled_blog: enabledBlog });
      onSaved(saved);
    } catch (e: any) {
      setErr(e?.message ?? 'save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-30 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-cream rounded-lg shadow-xl max-w-lg w-full p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-navy">
            {isEdit ? `Edit ${initial!.name}` : 'Add Language'}
          </h3>
          <button onClick={onClose} className="text-editorial-muted hover:text-navy">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-2xs uppercase tracking-wider text-editorial-muted/70 block mb-1">
              Code {isEdit && <span className="text-rust">(immutable)</span>}
            </label>
            <input
              type="text"
              value={code}
              onChange={e => setCode(e.target.value)}
              disabled={isEdit}
              placeholder="ta"
              className="w-full px-3 py-1.5 text-sm border border-cream-border rounded bg-white disabled:bg-cream-dark/30 disabled:text-editorial-muted font-mono"
            />
          </div>

          <div>
            <label className="text-2xs uppercase tracking-wider text-editorial-muted/70 block mb-1">Name</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Tamil"
              className="w-full px-3 py-1.5 text-sm border border-cream-border rounded bg-white"
            />
          </div>

          <div>
            <label className="text-2xs uppercase tracking-wider text-editorial-muted/70 block mb-1">
              Locale hint
            </label>
            <textarea
              value={localeHint}
              onChange={e => setLocaleHint(e.target.value)}
              rows={4}
              placeholder='e.g. "Tamil script for Indian readers in Chennai/Bangalore. Use natural Tamil words for skincare. Transliterate brand names."'
              className="w-full px-3 py-2 text-sm border border-cream-border rounded bg-white resize-none"
            />
            <p className="text-2xs text-editorial-muted/60 mt-1">
              Injected into the Gemini system prompt — describe script, register, and any do/don't rules.
            </p>
          </div>

          <div className="flex gap-6 pt-2">
            <label className="flex items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={enabledFaq}
                onChange={e => setEnabledFaq(e.target.checked)}
              />
              Generate FAQ answers
            </label>
            <label className="flex items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={enabledBlog}
                onChange={e => setEnabledBlog(e.target.checked)}
              />
              Generate blog posts
            </label>
          </div>

          {err && (
            <div className="flex items-start gap-2 px-3 py-2 bg-rust/10 border border-rust/30 rounded text-sm text-rust">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{err}</span>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-3 py-1.5 text-sm text-editorial-muted hover:text-navy">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-navy text-cream text-sm rounded hover:bg-navy/90 disabled:opacity-50"
          >
            <Save size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
