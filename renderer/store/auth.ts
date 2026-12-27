import { create } from 'zustand';

interface Owner { id: string; name: string; email: string; role: string }
interface AuthState {
  token?: string;
  owner?: Owner;
  setSession: (token: string, owner: Owner) => void;
  logout: () => void;
}

const saved = sessionStorage.getItem('session');
const initial = saved ? JSON.parse(saved) : {};

export const useAuth = create<AuthState>((set) => ({
  ...initial,
  setSession: (token, owner) => {
    sessionStorage.setItem('session', JSON.stringify({ token, owner }));
    set({ token, owner });
  },
  logout: () => {
    sessionStorage.removeItem('session');
    set({ token: undefined, owner: undefined });
  },
}));
