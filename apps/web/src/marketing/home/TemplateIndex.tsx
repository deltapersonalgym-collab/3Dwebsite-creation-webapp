'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SceneWatchContext } from '@/site-renderer/scene/watch';

/** Names beside one large screen. Everywhere else the screens lie in a row (sections.css). */
const INDEX = '(min-width: 1000px) and (hover: hover)';
/** Milliseconds. The pointer crosses other names on its way to the screen. */
const MEANT = 70;
const SETTLED = 300;

const HOLD = { hold: true };
const RUN = { hold: false };

export interface IndexItem {
  key: string;
  name: string;
  about: string;
  href: string;
  /** First screen of the template. */
  screen: ReactNode;
}

export function TemplateIndex({
  items,
  open,
  typefaces,
}: {
  items: IndexItem[];
  open: string;
  /** Stylesheet with those of all templates. The section about publishing shows one of them, too. */
  typefaces: string | undefined;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const [seen, setSeen] = useState(false);
  /** The typefaces, and the pictures of the others, are loaded once somebody is here. */
  const [met, setMet] = useState(false);
  const [live, setLive] = useState(false);
  const meant = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        const here = !!entry?.isIntersecting;
        setSeen(here);
        if (here) setMet(true);
      },
      { threshold: 0.15 },
    );
    observer.observe(list.current!);
    return () => {
      observer.disconnect();
      clearTimeout(meant.current);
    };
  }, []);
  useEffect(() => {
    if (!seen || !window.matchMedia(INDEX).matches) return;
    const timer = setTimeout(() => setLive(true), SETTLED);
    return () => {
      clearTimeout(timer);
      setLive(false);
    };
  }, [seen, active]);

  return (
    <>
      {/* Not with a precedence: React would keep a promise for it that fails unheard when the page is left */}
      {met && typefaces && <link rel="stylesheet" href={typefaces} />}
      <ul ref={list} className="home-index" role="list" data-met={met ? '' : undefined}>
        {items.map((item, i) => (
          <li key={item.key} data-on={i === active ? '' : undefined}>
            <a
              className="home-index__name"
              href={item.href}
              onFocus={() => setActive(i)}
              onPointerEnter={() => {
                clearTimeout(meant.current);
                meant.current = setTimeout(() => setActive(i), MEANT);
              }}
              onPointerLeave={() => clearTimeout(meant.current)}
            >
              {item.name}
            </a>
            <div className="home-index__view">
              <div className="home-screen">
                <div className="vx-fit home-screen__page" inert aria-hidden="true">
                  <SceneWatchContext value={live && i === active ? RUN : HOLD}>
                    {item.screen}
                  </SceneWatchContext>
                </div>
                {/* For the mouse. The name is the same link */}
                <a
                  className="home-screen__link"
                  href={item.href}
                  tabIndex={-1}
                  aria-hidden="true"
                />
              </div>
              <p className="home-index__about">
                <span>{item.about}</span>
                <a className="mk-link" href={item.href} tabIndex={-1} aria-hidden="true">
                  {open}
                </a>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
