import { ThemeToggle } from './ThemeToggle.js';

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="MorphDeck logo">
      <rect x="2" y="2" width="28" height="28" rx="6" className="fill-indigo-600" />
      <path d="M8 22V10l8 8 8-8v12" fill="none" stroke="white" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Header() {
  return (
    <header className="flex items-center justify-between border-b border-slate-200 px-6 py-3 dark:border-slate-700">
      <div className="flex items-center gap-3">
        <Logo />
        <span className="text-xl font-semibold tracking-tight">MorphDeck</span>
      </div>
      <ThemeToggle />
    </header>
  );
}
