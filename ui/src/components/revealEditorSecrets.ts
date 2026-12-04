import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { SecretFieldReq } from "@/ipc/types";

/** A stored secret to reveal into an editor. `key` defaults to `field`. */
export type EditorSecretRequest = SecretFieldReq & { key?: string };

export interface EditorSecretLoad {
  generation: { current: number };
  epoch: { current: number };
  onLocked: () => void;
  apply: (values: Readonly<Record<string, string>>) => void;
}

/**
 * Reveal secrets for an editor that just opened.
 * A newer load, or a book lock, drops the result. Callers apply a value
 * only when that field is still blank and its clear box is unchecked.
 */
export function beginEditorSecretLoad(
  client: CaiShenClient,
  requests: readonly EditorSecretRequest[],
  load: EditorSecretLoad,
): void {
  const gen = ++load.generation.current;
  const startEpoch = load.epoch.current;
  if (requests.length === 0) return;
  void (async () => {
    const values: Record<string, string> = {};
    let locked = false;
    await Promise.all(
      requests.map(async (req) => {
        try {
          const { key, ...secret } = req;
          const res = await client.revealSecret(secret);
          const value = (res.value ?? "").trim();
          if (value) values[key ?? req.field] = value;
        } catch (err) {
          if (normalizeIpcError(err).code === "locked") locked = true;
        }
      }),
    );
    if (gen !== load.generation.current || load.epoch.current !== startEpoch) return;
    if (locked) {
      load.onLocked();
      return;
    }
    if (Object.keys(values).length === 0) return;
    load.apply(values);
  })();
}
