import path from "./path.js";
export const projectRoot = "/app";
export const projectFile = (...segments) => path.resolve(projectRoot, ...segments);
