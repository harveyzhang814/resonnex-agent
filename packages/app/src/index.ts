// borrow-from: openclaw/src/channels (channel adapter structure); dropped: none (Phase 0 skeleton)
// @harvey-agent/app — IO + entry point; depends on lib + agent
export const APP_VERSION = "0.1.0-dev";
export { createHarveyApp } from "./host/app.js";
export type { HarveyApp, HarveyAppConfig } from "./host/app.js";
export type { AgentLike } from "@harvey-agent/agent";
