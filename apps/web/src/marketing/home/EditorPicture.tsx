import type { UiLocale } from '@/i18n/locales';
import { studioShot } from '../shots';
import { textsOf } from '../texts';

/** What the stage shows on computers, for all others: the editor as a picture that opens the real one. */
export function EditorPicture({
  locale,
  href,
}: {
  locale: UiLocale;
  href: (path: string) => string;
}) {
  const { editor, stage } = textsOf(locale);
  const phone = studioShot('phone', locale);
  const wide = studioShot('wide', locale);
  return (
    <section className="home-part home-editor">
      <div className="home-part__head">
        <h2>{editor.heading}</h2>
        <p>{editor.text}</p>
      </div>
      <a href={`${href('/try')}?template=shop`}>
        <picture>
          <source
            media="(min-width: 600px)"
            srcSet={wide.url}
            width={wide.width}
            height={wide.height}
          />
          <img
            src={phone.url}
            width={phone.width}
            height={phone.height}
            alt={editor.alt}
            loading="lazy"
            decoding="async"
          />
        </picture>
        <span className="mk-button">{stage.openEditor}</span>
      </a>
    </section>
  );
}
