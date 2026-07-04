'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Dashboard', ico: '◨' },
  { href: '/data', label: 'Market Data', ico: '⛁' },
  { href: '/strategies', label: 'Strategies', ico: '⚙' },
  { href: '/backtest', label: 'Backtest', ico: '▶' },
  { href: '/optimize', label: 'Optimize', ico: '◎' },
  { href: '/portfolio', label: 'Portfolio', ico: '◱' },
  { href: '/options', label: 'Options', ico: '⊗' },
  { href: '/compare', label: 'Compare', ico: '⇄' },
];

export default function Sidebar() {
  const path = usePathname();
  return (
    <aside className="sidebar no-print">
      <div className="sidebar-brand">
        <div className="logo">
          <span className="logo-mark">Q</span> QuantForge
        </div>
        <div className="tagline">No-code strategy lab · 100% local</div>
      </div>
      <nav>
        {LINKS.map((l) => {
          const active = l.href === '/' ? path === '/' : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href} className={`nav-link${active ? ' active' : ''}`}>
              <span className="nav-ico">{l.ico}</span>
              {l.label}
            </Link>
          );
        })}
      </nav>
      <div className="sidebar-foot">
        All data stays on this machine.
        <br />No cloud · no account · offline-ready
      </div>
    </aside>
  );
}
