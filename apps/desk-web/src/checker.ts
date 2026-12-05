/**
 * Where the "Check an agent" panel gets its checker. Undefined until kya-core's browser entry
 * (`@kya-desk/kya-core/browser`) is merged; while it is undefined the panel is not shown.
 */
import type { Checker } from './check-agent.js';

export const loadChecker: (() => Promise<Checker>) | undefined = undefined;
