import { create } from 'zustand';

interface Toast { id: number; text: string; kind: 'success' | 'error' }
let nextId = 1;

export const useToast = create<{ toasts: Toast[]; push: (text: string, kind?: Toast['kind']) => void; dismiss: (id: number) => void }>((set, get) => ({
  toasts: [],
  push: (text, kind = 'success') => {
    const id = nextId++;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => get().dismiss(id), 4000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
