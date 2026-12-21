"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { transcribe } from "@/lib/ai/client";
import { useI18n } from "@/lib/i18n";
import {
  addItems,
  clearTicked,
  createList,
  markSeen,
  removeItem,
  removeList,
  renameList,
  restore,
  toggleItem,
  type LocalLists,
} from "@/lib/lists/ops";
import type { SharedItem, SharedList } from "@/lib/lists/schema";
import { useSharedLists } from "@/lib/lists/useSharedLists";
import { spring } from "@/lib/motion";
import { useRecorder } from "@/lib/voice/useRecorder";
import { Brand } from "./Brand";
import { BackIcon, CheckIcon, CloseIcon, MicIcon, MoreIcon, PlusIcon, StopIcon } from "./Icon";
import { useToast, useUndoToast } from "./Toast";

const HASH = "#list=";
const openFromHash = () =>
  typeof location !== "undefined" && location.hash.startsWith(HASH)
    ? decodeURIComponent(location.hash.slice(HASH.length))
    : null;

/**
 * Shared lists (groceries, pharmacy...): the overview, and one list at a time (kept in the URL hash, so a
 * reload or the back button behaves). Every change is made on this phone first and synced after.
 */
export function ListsScreen() {
  const { t } = useI18n();
  const lists = useSharedLists();
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const read = () => setOpenId(openFromHash());
    const first = setTimeout(read, 0);
    window.addEventListener("hashchange", read);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", read);
    };
  }, []);

  const open = useCallback((id: string | null) => {
    if (id) location.hash = `${HASH}${encodeURIComponent(id)}`;
    else history.replaceState(null, "", location.pathname);
    setOpenId(id);
  }, []);

  const live = useMemo(() => lists.state.lists.filter((l) => !l.deleted), [lists.state.lists]);
  const current = live.find((l) => l.id === openId) ?? null;

  return (
    <div className="page-in mx-auto min-h-dvh w-full max-w-xl px-4 pt-[max(16px,env(safe-area-inset-top))] pb-40">
      <header className="flex items-center gap-1 py-3">
        {current ? (
          <button
            type="button"
            onClick={() => open(null)}
            aria-label={t("nav.back")}
            className="text-ink-2 hover:bg-surface-2 grid size-11 place-items-center rounded-full"
          >
            <BackIcon />
          </button>
        ) : (
          <Link
            href="/"
            aria-label={t("nav.back")}
            className="text-ink-2 hover:bg-surface-2 grid size-11 place-items-center rounded-full"
          >
            <BackIcon />
          </Link>
        )}
        <h1 className="t-lead min-w-0 truncate" data-bidi>
          {current ? current.name : t("lists.title")}
        </h1>
        <Brand className="ms-auto" />
      </header>

      <main>
        {lists.error && (lists.error === "lists_full" || lists.error === "items_full") && (
          <p role="alert" className="bg-danger/10 text-danger t-small mb-3 rounded-2xl px-4 py-3">
            {t(`lists.${lists.error}`)}
          </p>
        )}
        {lists.loaded &&
          (current ? (
            <ListView list={current} lists={lists} />
          ) : (
            <Overview lists={lists} live={live} onOpen={open} />
          ))}
      </main>
    </div>
  );
}

type Lists = ReturnType<typeof useSharedLists>;

function Overview({
  lists,
  live,
  onOpen,
}: {
  lists: Lists;
  live: SharedList[];
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const undoToast = useUndoToast();
  const [naming, setNaming] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (!lists.paired && !live.length) {
    return (
      <div className="max-w-[32ch] py-14">
        <h2 className="t-title">{t("lists.emptyTitle")}</h2>
        <p className="text-ink-2 mt-2">{t("lists.pairFirst")}</p>
        <Link
          href="/settings"
          className="bg-ink text-paper mt-5 inline-block rounded-full px-5 py-3 font-medium active:scale-95"
        >
          {t("lists.openSettings")}
        </Link>
      </div>
    );
  }

  const left = (id: string) =>
    lists.state.items.filter((i) => i.listId === id && !i.deleted && !i.done).length;
  const fresh = (id: string) =>
    lists.state.items.some(
      (i) =>
        i.listId === id && !i.deleted && i.by === "partner" && !lists.state.seen.includes(i.id),
    );

  const create = (name: string) => {
    let made = "";
    void lists
      .apply((s) => {
        const r = createList(s, name, new Date());
        made = r.list.id;
        return r.state;
      })
      .then(() => onOpen(made));
    setNaming(false);
  };

  const remove = (l: SharedList) => {
    setMenu(null);
    let ids: string[] = [];
    lists.apply((s) => {
      ids = [l.id, ...s.items.filter((i) => i.listId === l.id && !i.deleted).map((i) => i.id)];
      return removeList(s, l.id, new Date());
    });
    undoToast(t("lists.listDeleted", { name: l.name }), () =>
      lists.apply((s) => restore(s, ids, new Date())),
    );
  };

  return (
    <>
      <p className="t-micro text-ink-2 mb-3">
        {lists.paired
          ? t("lists.sharedWith", { name: lists.partnerName || t("partner.someone") })
          : t("lists.localOnly")}
      </p>

      {!live.length && (
        <div className="max-w-[32ch] pt-6 pb-8">
          <h2 className="t-title">{t("lists.emptyTitle")}</h2>
          <p className="text-ink-2 mt-2">{t("lists.emptyBody")}</p>
        </div>
      )}

      <ul className="rounded-group bg-surface overflow-hidden">
        <AnimatePresence initial={false}>
          {live.map((l) => (
            <motion.li
              key={l.id}
              layout
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.16 } }}
              transition={spring.soft}
              className="border-ink/5 relative border-b last:border-b-0"
            >
              {renaming === l.id ? (
                <NameForm
                  initial={l.name}
                  submitLabel={t("lists.save")}
                  onCancel={() => setRenaming(null)}
                  onSubmit={(n) => {
                    lists.apply((s) => renameList(s, l.id, n, new Date()));
                    setRenaming(null);
                  }}
                />
              ) : (
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => onOpen(l.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 text-start"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium" data-bidi>
                      {l.name}
                    </span>
                    {fresh(l.id) && <span aria-hidden className="bg-brand size-2 rounded-full" />}
                    <span className="t-small text-ink-2 tabular-nums">
                      {left(l.id) ? t("lists.left", { count: left(l.id) }) : t("lists.allDone")}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t("lists.options", { name: l.name })}
                    aria-expanded={menu === l.id}
                    onClick={() => setMenu(menu === l.id ? null : l.id)}
                    className="text-ink-2 hover:bg-surface-2 me-1 grid size-11 place-items-center rounded-full"
                  >
                    <MoreIcon />
                  </button>
                </div>
              )}
              {menu === l.id && (
                <div className="flex gap-2 px-4 pb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMenu(null);
                      setRenaming(l.id);
                    }}
                    className="t-small bg-surface-2 rounded-full px-4 py-2 font-medium active:scale-95"
                  >
                    {t("lists.rename")}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(l)}
                    className="t-small bg-danger/10 text-danger rounded-full px-4 py-2 font-medium active:scale-95"
                  >
                    {t("lists.deleteList")}
                  </button>
                </div>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
        <li>
          {naming ? (
            <NameForm
              initial=""
              submitLabel={t("lists.create")}
              onCancel={() => setNaming(false)}
              onSubmit={create}
            />
          ) : (
            <button
              type="button"
              onClick={() => setNaming(true)}
              className="text-brand-text flex w-full items-center gap-3 px-4 py-3.5 font-medium"
            >
              <PlusIcon className="size-5" />
              {t("lists.newList")}
            </button>
          )}
        </li>
      </ul>
    </>
  );
}

function NameForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  return (
    <form
      className="flex items-center gap-2 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <input
        autoFocus
        value={value}
        maxLength={40}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        placeholder={t("lists.namePlaceholder")}
        aria-label={t("lists.newList")}
        className="bg-surface-2 min-w-0 flex-1 rounded-full px-4 py-2.5"
        dir="auto"
      />
      <button
        type="submit"
        disabled={!value.trim()}
        className="bg-ink text-paper rounded-full px-4 py-2.5 font-medium active:scale-95 disabled:opacity-40"
      >
        {submitLabel}
      </button>
      <button
        type="button"
        onClick={onCancel}
        aria-label={t("lists.cancel")}
        className="text-ink-2 grid size-10 place-items-center rounded-full"
      >
        <CloseIcon className="size-5" />
      </button>
    </form>
  );
}

function ListView({ list, lists }: { list: SharedList; lists: Lists }) {
  const { t } = useI18n();
  const { show } = useToast();
  const undoToast = useUndoToast();
  const [text, setText] = useState("");
  const [hearing, setHearing] = useState(false);
  const [showTicked, setShowTicked] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { apply, state } = lists;

  const items = state.items.filter((i) => i.listId === list.id && !i.deleted);
  const open = items.filter((i) => !i.done);
  const ticked = items.filter((i) => i.done);

  // What the partner added is tagged until this list has been opened once with it on screen.
  const unseenKey = items
    .filter((i) => i.by === "partner" && !state.seen.includes(i.id))
    .map((i) => i.id)
    .join(" ");
  const [tagged, setTagged] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!unseenKey) return;
    const ids = unseenKey.split(" ");
    const id = setTimeout(() => {
      setTagged((s) => new Set([...s, ...ids]));
      void apply((s: LocalLists) => markSeen(s, ids));
    }, 0);
    return () => clearTimeout(id);
  }, [unseenKey, apply]);

  const add = () => {
    // "milk, eggs, bread" is three items.
    const titles = text.split(/[,،\n]/);
    if (!titles.some((x) => x.trim())) return;
    apply((s) => addItems(s, list.id, titles, new Date()).state);
    setText("");
    input.current?.focus();
  };

  const rec = useRecorder({
    onRecorded: async (audio) => {
      setHearing(true);
      try {
        const said = (await transcribe(audio)).trim();
        if (said) setText((v) => (v.trim() ? `${v.trim()}, ${said}` : said));
        else show({ message: t("voice.empty") });
      } catch {
        show({ message: t("voice.failed") });
      } finally {
        setHearing(false);
        input.current?.focus();
      }
    },
    onError: (kind) => show({ message: t(`voice.${kind}`) }),
  });
  const recording = rec.state !== "idle";

  const del = (item: SharedItem) => {
    apply((s) => removeItem(s, item.id, new Date()));
    undoToast(t("lists.itemDeleted", { title: item.title }), () =>
      apply((s) => restore(s, [item.id], new Date())),
    );
  };

  const clear = () => {
    let cleared: string[] = [];
    apply((s) => {
      const r = clearTicked(s, list.id, new Date());
      cleared = r.cleared;
      return r.state;
    });
    undoToast(t("lists.cleared", { count: ticked.length }), () =>
      apply((s) => restore(s, cleared, new Date())),
    );
  };

  const row = (item: SharedItem) => (
    <ItemRow
      key={item.id}
      item={item}
      fresh={tagged.has(item.id)}
      partnerName={lists.partnerName || t("partner.someone")}
      onToggle={() => apply((s) => toggleItem(s, item.id, new Date()))}
      onDelete={() => del(item)}
    />
  );

  return (
    <>
      <form
        className="bg-surface flex items-center gap-1 rounded-full py-1 ps-4 pe-1"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("lists.addItem")}
          aria-label={t("lists.addItem")}
          className="min-w-0 flex-1 bg-transparent py-2.5 outline-none"
          dir="auto"
          enterKeyHint="done"
        />
        <button
          type="button"
          aria-label={recording ? t("voice.close") : t("lists.dictate")}
          aria-pressed={recording}
          disabled={hearing}
          onClick={() => (recording ? rec.stop() : void rec.start())}
          className={`grid size-10 place-items-center rounded-full transition-colors ${
            recording ? "bg-danger text-white" : "text-ink-2 hover:bg-surface-2"
          } ${hearing ? "animate-pulse" : ""}`}
        >
          {recording ? <StopIcon className="size-5" /> : <MicIcon className="size-5" />}
        </button>
        <button
          type="submit"
          disabled={!text.trim()}
          className="bg-ink text-paper rounded-full px-4 py-2 font-medium active:scale-95 disabled:opacity-40"
        >
          {t("lists.add")}
        </button>
      </form>

      {!items.length && <p className="text-ink-2 py-10 text-center">{t("lists.emptyList")}</p>}

      {open.length > 0 && (
        <ul className="rounded-group bg-surface mt-4 overflow-hidden">
          <AnimatePresence initial={false}>{open.map(row)}</AnimatePresence>
        </ul>
      )}

      {ticked.length > 0 && (
        <section className="mt-6">
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-expanded={showTicked}
              onClick={() => setShowTicked((v) => !v)}
              className="t-small text-ink-2 flex items-center gap-1.5 py-2 font-medium"
            >
              <span
                aria-hidden
                className={`inline-block transition-transform ${showTicked ? "rotate-90" : ""}`}
              >
                ›
              </span>
              {t("lists.ticked", { count: ticked.length })}
            </button>
            <button
              type="button"
              onClick={clear}
              className="t-small text-brand-text rounded-full px-3 py-2 font-medium active:scale-95"
            >
              {t("lists.clearTicked")}
            </button>
          </div>
          {showTicked && (
            <ul className="rounded-group bg-surface mt-1 overflow-hidden">
              <AnimatePresence initial={false}>{ticked.map(row)}</AnimatePresence>
            </ul>
          )}
        </section>
      )}
    </>
  );
}

function ItemRow({
  item,
  fresh,
  partnerName,
  onToggle,
  onDelete,
}: {
  item: SharedItem;
  fresh: boolean;
  partnerName: string;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  // The tick shows at once; the saved state catches up a moment later (a new updatedAt ends the override).
  const [pressed, setPressed] = useState<{ at: string; done: boolean } | null>(null);
  const done = pressed && pressed.at === item.updatedAt ? pressed.done : item.done;
  return (
    <motion.li
      layout
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0, transition: { duration: 0.16 } }}
      transition={spring.soft}
      className="border-ink/5 group flex items-center border-b last:border-b-0"
    >
      <label className="relative flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 ps-4">
        <input
          type="checkbox"
          checked={done}
          onChange={() => {
            setPressed({ at: item.updatedAt, done: !done });
            onToggle();
          }}
          aria-label={item.title}
          className="peer absolute inset-0 z-10 size-full cursor-pointer appearance-none opacity-0"
        />
        <span
          aria-hidden
          className={`peer-focus-visible:ring-brand grid size-6 shrink-0 place-items-center rounded-full border-2 transition-all duration-[var(--t-base)] ease-[var(--ease-spring)] peer-focus-visible:ring-2 ${
            done
              ? "border-brand bg-brand text-brand-glyph scale-110"
              : "border-ink-2/50 group-hover:border-brand"
          }`}
        >
          <CheckIcon className={`check size-4 ${done ? "check-on" : ""}`} />
        </span>
        <span
          data-bidi
          className={`min-w-0 flex-1 truncate transition-colors ${done ? "text-ink-2 line-through" : ""}`}
        >
          {item.title}
        </span>
        {fresh && (
          <span className="t-micro bg-brand-soft text-brand-text shrink-0 rounded-full px-2 py-0.5">
            {t("lists.fromPartner", { name: partnerName })}
          </span>
        )}
      </label>
      <button
        type="button"
        onClick={onDelete}
        aria-label={t("lists.deleteItem", { title: item.title })}
        className="text-ink-2 hover:bg-surface-2 me-1 grid size-11 shrink-0 place-items-center rounded-full"
      >
        <CloseIcon className="size-5" />
      </button>
    </motion.li>
  );
}
