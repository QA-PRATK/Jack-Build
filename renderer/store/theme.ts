import { create } from 'zustand';

type Theme = 'light' | 'dark';
const apply = (t: Theme) => document.documentElement.classList.toggle('dark', t === 'dark');
const initial = (localStorage.getItem('theme') as Theme) ?? 'light';
apply(initial);

export const useTheme = create<{ theme: Theme; toggle: () => void }>((set, get) => ({
  theme: initial,
  toggle: () => {
    const next: Theme = get().theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('theme', next);
    apply(next);
    set({ theme: next });
  },
}));
