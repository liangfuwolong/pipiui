import { promises as fs } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

/** Preserve atomic replacement while tolerating brief Windows sharing locks. */
export async function renameWithRetry(source: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (process.platform !== "win32" || attempt >= 6
        || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
      await delay(25 * 2 ** attempt);
    }
  }
}
