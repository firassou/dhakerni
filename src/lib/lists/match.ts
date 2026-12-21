import type { SharedList } from "./schema";

/**
 * Finds the list a person named by voice ("add milk to groceries", "زيد الحليب للكورسة"). The model returns
 * the name as it was said; the match is done here, so it is the same every time and needs no AI.
 */

// Leading articles and "list" words, after lowercasing and stripping accents.
const LEADING = /^(?:the |la |le |les |l'|l’|al-|el-|liste (?:des |de |du |d')?|list of )+/;
const TRAILING = / (?:list|liste)$/;
const ARABIC_ARTICLE = /^ال(?=\S{2,})/;

/** Groups of names for the same list, in English, French and Derja. Add a group (and a test) to extend. */
const ALIASES: string[][] = [
  [
    "groceries",
    "grocery",
    "shopping",
    "courses",
    "course",
    "kourse",
    "كورسة",
    "قضية",
    "قضيان",
    "مقاضي",
  ],
  ["pharmacy", "pharmacie", "صيدلية", "فرمسية", "فارمسي"],
  ["market", "marche", "سوق", "مرشي"],
  ["gifts", "gift", "cadeaux", "cadeau", "هدايا", "هدية"],
];

function base(raw: string): string {
  let s = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "") // accents and Arabic harakat
    .replace(/[\u0640]/g, "") // tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
  s = s.replace(LEADING, "").replace(TRAILING, "").trim();
  s = s.replace(ARABIC_ARTICLE, "");
  // One plural rule per language family: groceries -> grocery, cadeaux -> cadeau, courses -> course.
  if (/[a-z]$/.test(s)) {
    if (s.endsWith("ies") && s.length > 4) s = `${s.slice(0, -3)}y`;
    else if (s.endsWith("aux") && s.length > 4) s = s.slice(0, -1);
    else if (s.endsWith("s") && !s.endsWith("ss") && s.length > 3) s = s.slice(0, -1);
  }
  return s;
}

const ALIAS = new Map<string, string>();
for (const group of ALIASES) {
  const key = base(group[0]);
  for (const name of group) ALIAS.set(base(name), key);
}

export function normalizeListName(raw: string): string {
  const s = base(raw);
  return ALIAS.get(s) ?? s;
}

/** The live list the spoken name stands for, or null. Two matches: the one made first. */
export function matchList(spoken: string, lists: readonly SharedList[]): SharedList | null {
  const want = normalizeListName(spoken);
  if (!want) return null;
  const hits = lists.filter((l) => !l.deleted && normalizeListName(l.name) === want);
  return hits.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}
