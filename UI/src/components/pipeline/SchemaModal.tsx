import { useState } from 'react';
import { X, Check, AlertCircle } from 'lucide-react';

interface Props {
  schema: Record<string, unknown>;
  onSave: (schema: Record<string, unknown>) => void;
  onClose: () => void;
}

export default function SchemaModal({ schema, onSave, onClose }: Props) {
  const [value, setValue] = useState(JSON.stringify(schema, null, 2));
  const [error, setError] = useState('');

  const handleSave = () => {
    try {
      const parsed = JSON.parse(value);
      onSave(parsed);
      onClose();
    } catch {
      setError('Invalid JSON');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/20 backdrop-blur-sm">
      <div className="bg-white border border-cream-border rounded w-full max-w-2xl shadow-lg">
        <div className="flex items-center justify-between px-5 py-4 border-b border-cream-border">
          <div>
            <p className="section-label text-2xs mb-0.5">Schema Editor</p>
            <p className="text-sm font-medium text-navy">Structured Data (JSON-LD)</p>
          </div>
          <button onClick={onClose} className="text-editorial-muted hover:text-navy">
            <X size={16} />
          </button>
        </div>
        <div className="p-5">
          <textarea
            value={value}
            onChange={(e) => { setValue(e.target.value); setError(''); }}
            rows={16}
            className="w-full font-mono text-xs border border-cream-border rounded px-3 py-2.5 outline-none focus:border-navy resize-none bg-cream text-editorial-text"
            spellCheck={false}
          />
          {error && (
            <p className="flex items-center gap-1.5 text-xs text-rust mt-2">
              <AlertCircle size={12} /> {error}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-cream-border">
          <button onClick={onClose} className="btn-secondary">Cancel</button>
          <button onClick={handleSave} className="btn-primary flex items-center gap-1.5">
            <Check size={13} /> Save schema
          </button>
        </div>
      </div>
    </div>
  );
}
