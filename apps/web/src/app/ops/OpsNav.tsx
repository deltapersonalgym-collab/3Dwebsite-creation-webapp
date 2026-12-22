'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/ops/customers', label: '顧客管理' },
  { href: '/ops/support', label: '問い合わせ対応' },
  { href: '/ops/extensions', label: '拡張の審査' },
];

export function OpsNav() {
  const path = usePathname();
  return (
    <nav className="ops-nav" aria-label="運営メニュー">
      {LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={path.startsWith(l.href) ? 'page' : undefined}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
