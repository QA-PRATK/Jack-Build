import { useLocation } from 'react-router-dom';
import { MODULES } from '../components/Layout';

export default function Planned() {
  const { pathname } = useLocation();
  const m = MODULES.find((x) => x.path === pathname);
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{m?.label ?? 'Module'}</h1>
      <p className="mt-2 text-slate-500">This module is built in Phase {m?.phase}. The database model and calculation rules it relies on are already in place.</p>
    </div>
  );
}
