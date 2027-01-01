'use client';

import { Fragment, useEffect, useState, type DragEvent } from 'react';
import { AiChatProvider } from './ai/chat';
import { Canvas } from './canvas/Canvas';
import { useStudio } from './context';
import { Inspector } from './inspector/Inspector';
import { PartAiProvider } from './inspector/part-ai';
import { Bands, Notices } from './Notices';
import { LeftPanel, Rail } from './Rail';
import { useShortcuts } from './shortcuts';
import { TopBar } from './TopBar';
import './studio.css';

// A file dropped beside its target would replace the studio in the browser
const stay = (e: DragEvent) => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
};

/**
 * What one sees of the studio. The page itself fills the screen and is edited where it stands. Tools
 * sit on the left edge, the settings of whatever is selected on the right, and `\` puts both away.
 */
export function Shell() {
  const { ai, canEdit } = useStudio();
  return (
    <PartAiProvider>
      {ai && canEdit ? (
        <AiChatProvider>
          <Layout />
        </AiChatProvider>
      ) : (
        <Layout />
      )}
    </PartAiProvider>
  );
}

function Layout() {
  const s = useStudio();
  useShortcuts();
  // The page answers from here on, and has taken the layout for its width. Until then nothing may be
  // chosen: a language picked too early would show in the bar while another one is edited
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div
      ref={s.root}
      className="vx-studio"
      inert={!ready || !s.active}
      data-ready={ready || undefined}
      data-narrow={s.narrow || undefined}
      data-playing={s.playing || undefined}
      data-embedded={s.embed ? '' : undefined}
      data-window={s.embed ? '' : undefined}
      onDragOver={stay}
      onDrop={stay}
    >
      <TopBar key={s.round} />
      <div className="vx-work">
        {!s.playing && (
          <Fragment key={`tools.${s.round}`}>
            <Rail />
            <LeftPanel />
          </Fragment>
        )}
        <div className="vx-stage">
          <Bands />
          <Canvas />
          <Notices />
        </div>
        {!s.playing && <Inspector key={`settings.${s.round}`} />}
      </div>
    </div>
  );
}
