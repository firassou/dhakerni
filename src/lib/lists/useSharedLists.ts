"use client";

import { useCallback, useEffect, useState } from "react";
import { getPairing } from "../partner/partner";
import { emptyLists, type LocalLists } from "./ops";
import { LISTS_CHANGED, loadLists, updateLists } from "./store";
import { syncNow, type SyncOutcome } from "./sync";

const POLL_MS = 20_000;

/**
 * The shared lists for a screen: the phone's copy at once, kept in step with the partner's while the screen
 * is open (on opening, on coming back to the tab, when the connection returns, and every 20 seconds).
 * `error` is the last sync's problem worth showing (`lists_full`, `items_full`), else null.
 */
export function useSharedLists() {
  const [state, setState] = useState<LocalLists>(emptyLists);
  const [loaded, setLoaded] = useState(false);
  const [paired, setPaired] = useState(false);
  const [error, setError] = useState<SyncOutcome | null>(null);

  const reload = useCallback(async () => {
    const [s, p] = await Promise.all([loadLists(), getPairing().catch(() => null)]);
    setState(s);
    setPaired(!!p);
    setLoaded(true);
  }, []);

  const sync = useCallback(async () => {
    const r = await syncNow();
    setError(r === "lists_full" || r === "items_full" ? r : null);
    if (r === "unpaired") setPaired(false);
  }, []);

  const apply = useCallback(
    (fn: (s: LocalLists) => LocalLists) => {
      void updateLists(fn).then(() => sync());
    },
    [sync],
  );

  useEffect(() => {
    const first = setTimeout(() => void reload().then(sync), 0);
    const onChange = () => void reload();
    const onVisible = () => document.visibilityState === "visible" && void sync();
    const onOnline = () => void sync();
    const onMessage = (e: MessageEvent) => e.data?.type === "lists-changed" && void sync();
    const poll = setInterval(() => document.visibilityState === "visible" && void sync(), POLL_MS);
    window.addEventListener(LISTS_CHANGED, onChange);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      window.removeEventListener(LISTS_CHANGED, onChange);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, [reload, sync]);

  return { state, loaded, paired, error, apply, sync };
}
