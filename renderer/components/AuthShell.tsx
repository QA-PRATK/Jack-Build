import { ReactNode } from 'react';

export function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-ink-900 p-6">
      <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-md'} rounded-xl bg-white p-8 shadow-xl dark:bg-ink-800`}>
        <h1 className="text-2xl font-semibold text-ink-800 dark:text-white">{title}</h1>
        <p className="mb-6 mt-1 text-sm text-slate-500">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}
