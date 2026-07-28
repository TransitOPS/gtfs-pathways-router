import { spawn } from "node:child_process";

/**
 * @param {string} url
 * @param {string} [platform]
 * @param {typeof spawn} [spawnFn]
 * @returns {Promise<boolean>}
 */
export function openBrowser(url, platform = process.platform, spawnFn = spawn) {
  return new Promise((resolve) => {
    let command;
    let args;
    if (platform === "darwin") {
      command = "open";
      args = [url];
    } else if (platform === "win32") {
      command = "cmd";
      args = ["/c", "start", "", url];
    } else {
      command = "xdg-open";
      args = [url];
    }

    let child;
    try {
      child = spawnFn(command, args, { detached: true, stdio: "ignore" });
    } catch {
      resolve(false);
      return;
    }

    child.on("error", () => resolve(false));
    child.unref();
    process.nextTick(() => resolve(true));
  });
}
