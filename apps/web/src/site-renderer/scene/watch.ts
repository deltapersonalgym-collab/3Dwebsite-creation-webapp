'use client';

import type { Scene } from '@mirai/site-schema';
import { createContext } from 'react';
import type { SceneEngine } from './engine';

/**
 * What a page of voxigon itself does with the 3D of a site it shows. The markup around the scene comes
 * from the server there, so this reaches the scene past it. Published sites never have one.
 */
export interface SceneWatch {
  /** The picture stays and no engine starts. */
  hold?: boolean;
  /**
   * The visitor starts the 3D where it does not start by itself, as on a published site. Without this
   * the picture simply stays there.
   */
  offer?: boolean;
  /** Receives the engine once it draws, and null when it goes away. */
  onEngine?: (engine: SceneEngine | null) => void;
  /** Tells which step of a story is on screen. */
  onStep?: (step: number) => void;
  /** Where the story stands (0 = first step), read on every scroll, in place of the way of its sections. */
  progress?: () => number;
  /** Changes to the scene that the visitor made on the page. */
  scene?: Partial<Scene>;
  /** Files of the visitor in place of those of the page, by assetKey(). */
  assets?: Record<string, string>;
}

export const SceneWatchContext = createContext<SceneWatch | null>(null);
