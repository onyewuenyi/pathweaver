import type { Codex } from '../data/glossary';
import type { TreeModel, TreeNode } from '../data/model';
import type { TreeView } from '../gfx/treeView';
import type { Build } from '../state/build';

/** Something the detail card can show. */
export type InspectTarget = { type: 'node'; node: TreeNode } | { type: 'keyword'; id: string } | { type: 'skill'; name: string };

export interface Ctx {
  model: TreeModel;
  build: Build;
  view: TreeView;
  codex: Codex;
  root: HTMLElement;
  /** `hold` keeps a message with an action up for that many seconds instead of the usual five. */
  toast(message: string, action?: { label: string; run: () => void; hold?: number }): void;
  /** Open the detail card on a node, keyword or skill. */
  inspect(target: InspectTarget): void;
  /** Ask the player to pick a class (nothing can be allocated without one). */
  needClass(): void;
}
