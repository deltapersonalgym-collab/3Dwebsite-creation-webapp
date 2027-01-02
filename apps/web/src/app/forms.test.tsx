import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messagesFor } from '@/i18n/messages';
import { InquiryForm } from '@/marketing/enterprise/InquiryForm';
import { textsOf } from '@/marketing/texts';
import ForgotPasswordPage from './(auth)/forgot-password/page';
import { AcceptInvite } from './(auth)/invite/AcceptInvite';
import { LoginForm } from './(auth)/login/LoginForm';
import ResetPasswordPage from './(auth)/reset-password/page';
import { SignupForm } from './(auth)/signup/SignupForm';
import { PasswordClient } from './app/account/PasswordClient';
import { SupportClient } from './app/[orgSlug]/support/SupportClient';
import { ShareGate } from './share/[token]/[[...slug]]/ShareGate';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const SRC = path.join(process.cwd(), 'src');

/** Whether each form of a component is sent in the body of a request */
function formsIn(file: string): boolean[] {
  const text = readFileSync(path.join(SRC, file), 'utf8');
  if (!text.includes('<form')) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const out: boolean[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(source) === 'form')
      out.push(node.attributes.properties.some((p) => p.getText(source) === 'method="post"'));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

// Until the scripts of a page have run, the browser sends a form by itself. Without a method it writes the fields into
// the address, and a password then stands in the history and in every log on the way
describe('a form that is faster than the scripts of its page', () => {
  it('never puts what was typed into the address', () => {
    const forms = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => formsIn(file).map((post) => ({ file, post })));
    expect(forms.length).toBeGreaterThan(20);
    expect(forms.filter((f) => !f.post).map((f) => f.file)).toEqual([]);
  });

  const { use: _, ...words } = textsOf('ja').enterprise.form;
  const screens: [string, ReactNode][] = [
    ['login', <LoginForm key="" next="/app" />],
    ['sign-up', <SignupForm key="" next="/app" />],
    ['a forgotten password', <ForgotPasswordPage key="" />],
    ['a new password', <ResetPasswordPage key="" />],
    ['an invitation', <AcceptInvite key="" token="t" />],
    ['the password of an account', <PasswordClient key="" email="hana@example.com" />],
    ['an inquiry', <InquiryForm key="" words={words} children={null} />],
    ['a limited share', <ShareGate key="" token="t" />],
    [
      'a request to the support',
      <SupportClient
        key=""
        orgId="o"
        orgSlug="o"
        seesAll
        categories={{ other: '' }}
        initial={[]}
      />,
    ],
  ];
  it.each(screens)('waits: %s', (_name, screen) => {
    const html = renderToString(
      <I18nProvider locale="ja" messages={messagesFor('ja', { ai: true })}>
        {screen}
      </I18nProvider>,
    );
    const form = html.match(/<form\b.*?<\/form>/s)![0];
    const buttons = form.match(/<button(?![^>]*type="button")[^>]*>/g)!;
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain(' disabled=""');
  });
});
