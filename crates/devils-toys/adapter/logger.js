export const logger = Object.fromEntries(
  ["debug", "info", "warn", "error"].map((level) => [
    level,
    (message, data) => native("event", { level, message, data })
  ])
);
