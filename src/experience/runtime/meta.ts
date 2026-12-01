import { CONTRIBUTIONS } from '../../content/evidence';

/** Number of constellation nodes: one per verified contribution in the inventory. */
export const CONTRIBUTION_COUNT = CONTRIBUTIONS.length;
export const CONTRIBUTION_WEIGHTS = CONTRIBUTIONS.map((c) => (c.status === 'merged' ? 1 : 0.55));
