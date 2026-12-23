import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Logo } from '@/components/Brand';
import { Icon } from '@/components/Icon';
import type { UiLocale } from '@/i18n/locales';
import { metadataOf, placeOf } from '@/marketing/place';
import { fill, textsOf } from '@/marketing/texts';
import { templateSheet } from '@/server/fonts';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate, TEMPLATE_KEYS, type TemplateKey } from '@/templates';
import { templateStill } from '@/templates/stills';
import '@/site-renderer/site.css';
import '@/marketing/marketing.css';
import '@/marketing/demo.css';

type Props = {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

function keyOf(key: string): TemplateKey {
  const found = TEMPLATE_KEYS.find((k) => k === key);
  if (!found) notFound();
  return found;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = keyOf((await params).key);
  const words = (locale: UiLocale) => {
    const { templates, demo } = textsOf(locale);
    return {
      title: fill(demo.bar, { name: templates.names[key] }),
      description: templates.about[key],
    };
  };
  return metadataOf(`/templates/${key}`, words, key);
}

/** A template as a whole site, at work: every page, with the 3D running. The bar below it starts a site from it. */
export default async function TemplateDemo({ params, searchParams }: Props) {
  const key = keyOf((await params).key);
  const { locale, href } = await placeOf(`/templates/${key}`);
  const { templates, demo, header } = textsOf(locale);
  const doc = buildTemplate(key, { name: templates.company, lang: locale });
  const { page: slug = '' } = await searchParams;
  const page = doc.pages.find((p) => p.slug === slug);
  if (!page) notFound();
  const here = href(`/templates/${key}`);
  const stills = { wide: templateStill(key, 'wide'), phone: templateStill(key, 'phone') };
  const typefaces = await templateSheet(locale, key);
  return (
    <div className="demo">
      {typefaces && <link rel="stylesheet" href={typefaces} />}
      <SitePage
        ctx={{
          doc,
          page,
          lang: locale,
          mode: 'preview',
          typeset: typefaces !== undefined,
          assetUrl: () => null,
          stills: (id) => (id === doc.pages[0]!.scene?.id ? stills : null),
          pageHref: (id) => {
            const target = doc.pages.find((p) => p.id === id);
            return target?.slug ? `${here}?page=${target.slug}` : here;
          },
        }}
      />
      <aside className="demo-bar" aria-label={fill(demo.bar, { name: templates.names[key] })}>
        <a className="demo-bar__home" href={href('/')} aria-label={header.home}>
          <Logo height={16} aria-hidden />
        </a>
        <p>
          <span>{fill(demo.bar, { name: templates.names[key] })}</span>
          {/* Phones have no room for more than the name */}
          <span aria-hidden="true">{templates.names[key]}</span>
        </p>
        <a className="demo-bar__back" href={`${href('/')}#templates`}>
          <Icon name="close" size={20} />
          <span>{demo.back}</span>
        </a>
        <a
          className="mk-button mk-button--main mk-button--small"
          href={`${href('/try')}?template=${key}`}
        >
          {demo.use}
        </a>
      </aside>
    </div>
  );
}
