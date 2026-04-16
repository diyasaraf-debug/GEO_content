import { useEffect } from 'react';
import { CheckCircle, XCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error';
  message: string;
}

interface Props {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export default function Toast({ toasts, onDismiss }: Props) {
  return (
    <div className="fixed bottom-6 right-6 flex flex-col gap-2 z-50">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onDismiss }: { toast: ToastMessage; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), 3000);
    return () => clearTimeout(timer);
  }, [toast.id, onDismiss]);

  return (
    <div className={`flex items-center gap-2 px-4 py-3 rounded border text-sm shadow-sm ${
      toast.type === 'success'
        ? 'bg-white border-emerald-200 text-emerald-800'
        : 'bg-white border-red-200 text-red-800'
    }`}>
      {toast.type === 'success' ? <CheckCircle size={14} /> : <XCircle size={14} />}
      <span>{toast.message}</span>
      <button onClick={() => onDismiss(toast.id)} className="ml-2 opacity-50 hover:opacity-100">
        <X size={12} />
      </button>
    </div>
  );
}
