'use client';

import Link from 'next/link';
import { PageTabs } from '@/components/PageTabs';

export function SiteTabs(props: {
  label: string;
  links: readonly { href: string; label: string }[];
}) {
  return <PageTabs {...props} as={Link} className="site-tabs" />;
}
