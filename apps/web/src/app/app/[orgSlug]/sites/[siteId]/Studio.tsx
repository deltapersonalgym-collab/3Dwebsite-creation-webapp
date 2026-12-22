'use client';

import { useEffect, useState, type DragEvent } from 'react';
import { Canvas } from './studio/canvas/Canvas';
import { StudioProvider, useStudio, type StudioProps } from './studio/context';
import { Inspector } from './studio/inspector/Inspector';
import { PartAiProvider } from './studio/inspector/part-ai';
import { Bands, Notices } from './studio/Notices';
import { LeftPanel, Rail } from './studio/Rail';
import { useShortcuts } from './studio/shortcuts';
import { useStills } from './studio/stills';
import { TopBar } from './studio/TopBar';
import './studio/studio.css';

/**
 * The studio. The page itself fills the screen and is edited where it stands. Tools sit on the left
 * edge, the settings of whatever is selected on the right, and `\` puts both away.
 */
export function Studio(props: StudioProps) {
  return (
    <StudioProvider {...props}>
      <PartAiProvider>
        <Shell />
      </PartAiProvider>
    </StudioProvider>
  );
}

// A file dropped beside its target would replace the studio in the browser
const stay = (e: DragEvent) => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
};

function Shell() {
  const s = useStudio();
  useShortcuts();
  useStills();
  // The page answers from here on, and has taken the layout for its width. Until then nothing may be
  // chosen: a language picked too early would show in the bar while another one is edited
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div
      className="vx-studio"
      inert={!ready}
      data-ready={ready || undefined}
      data-narrow={s.narrow || undefined}
      data-playing={s.playing || undefined}
      onDragOver={stay}
      onDrop={stay}
    >
      <TopBar />
      <div className="vx-work">
        {!s.playing && (
          <>
            <Rail />
            <LeftPanel />
          </>
        )}
        <div className="vx-stage">
          <Bands />
          <Canvas />
          <Notices />
        </div>
        {!s.playing && <Inspector />}
      </div>
    </div>
  );
}
