import { PageTabs } from '@/components/PageTabs';

const LINKS = [
  { href: '/ops/customers', label: '顧客管理' },
  { href: '/ops/support', label: '問い合わせ対応' },
  { href: '/ops/inquiries', label: 'Enterprise の相談' },
  { href: '/ops/extensions', label: '拡張の審査' },
];

export function OpsNav() {
  return <PageTabs label="運営メニュー" links={LINKS} className="ops-nav" />;
}
