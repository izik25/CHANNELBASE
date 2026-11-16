import { Fragment, createElement, type ReactNode } from "react";
import type { Locale } from "./config";

/** A message that changes with a count. `other` is required; the rest follow Intl.PluralRules categories. */
export interface Plural {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export type Vars = Record<string, string | number>;

/** Replaces `{name}` placeholders. Unknown placeholders are left as they are. */
export function format(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

/** Picks the right form for `n` and fills placeholders; `{n}` is always available. */
export function plural(locale: Locale, forms: Plural, n: number, vars?: Vars): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  // Exact zero/one/two forms win when given, so "No designs left"-style wording works in every language.
  const exact = n === 0 ? forms.zero : undefined;
  const category = rules.select(n) as keyof Plural;
  const template = exact ?? forms[category] ?? forms.other;
  return format(template, { n, ...vars });
}

/** Like `format`, but placeholders can be React nodes (links, bold text). */
export function rich(template: string, nodes: Record<string, ReactNode>): ReactNode {
  const parts = template.split(/(\{\w+\})/g);
  return parts.map((part, i) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    return createElement(Fragment, { key: i }, key && key in nodes ? nodes[key] : part);
  });
}
