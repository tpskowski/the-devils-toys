import { describe, expect, it } from "vitest";
import { tablesAppUrl, tablesLaunch } from "./tables-app";

const origin = { protocol: "http:", hostname: "localhost" };

describe("finding The Devil's Tables", () => {
  it("uses this host on the editor's own port", () => {
    expect(tablesAppUrl({ url: "", port: 4100 }, origin)).toBe("http://localhost:4100");
  });

  it("keeps the scheme and host the game was reached on", () => {
    expect(tablesAppUrl({ url: "", port: 4100 }, { protocol: "https:", hostname: "table.example" })).toBe(
      "https://table.example:4100"
    );
  });

  it("prefers an explicit address, which is how a reverse proxy moves it", () => {
    expect(tablesAppUrl({ url: "https://tables.example/", port: 4100 }, origin)).toBe("https://tables.example/");
  });

  it("uses the editor's dev server in development, not the API port", () => {
    expect(tablesAppUrl({ url: "", port: 4100 }, origin, 10667)).toBe("http://localhost:10667");
  });

  it("still honours an explicit address in development", () => {
    expect(tablesAppUrl({ url: "https://tables.example", port: 4100 }, origin, 10667)).toBe("https://tables.example");
  });

  it("offers nothing when the server has not said where it is", () => {
    expect(tablesAppUrl(undefined, origin)).toBe("");
  });
});

describe("starting The Devil's Tables", () => {
  const app = { url: "", running: false, port: 4100, command: "devils-toys tables" };
  it("starts both Vite and the API in development unless the editor is external", () => {
    expect(tablesLaunch(app, true)).toBe("npm run dev:tables");
    expect(tablesLaunch({ ...app, url: "https://tables.example" }, true)).toBe(app.command);
  });
  it("keeps the supplied launcher and requires an explicit directory when the game used one", () => {
    for (const command of ["./run-rust.sh tables", ".\\run-rust.ps1 tables", app.command]) {
      expect(tablesLaunch({ ...app, command }, false)).toBe(command);
      expect(tablesLaunch({ ...app, command, explicitDataDir: true }, false)).toBe(command + " --data-dir");
    }
    expect(tablesLaunch({ ...app, command: "npm run start:tables", explicitDataDir: true }, false)).toBe(
      "npm run start:tables -- --data-dir"
    );
    expect(tablesLaunch({ ...app, explicitDataDir: true }, true)).toBeUndefined();
  });
});
