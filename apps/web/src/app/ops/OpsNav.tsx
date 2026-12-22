'use client';

import { usePathname } from 'next/navigation';
import { DocumentLink } from '@/components/DocumentLink';

const LINKS = [
  { href: '/ops/customers', label: '顧客管理' },
  { href: '/ops/support', label: '問い合わせ対応' },
  { href: '/ops/inquiries', label: 'Enterprise の相談' },
  { href: '/ops/extensions', label: '拡張の審査' },
];

export function OpsNav() {
  const path = usePathname();
  return (
    <nav className="ops-nav" aria-label="運営メニュー">
      {LINKS.map((l) => (
        <DocumentLink
          key={l.href}
          href={l.href}
          aria-current={path.startsWith(l.href) ? 'page' : undefined}
        >
          {l.label}
        </DocumentLink>
      ))}
    </nav>
  );
}
