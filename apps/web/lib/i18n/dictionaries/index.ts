import type { Locale } from "../config";
import { ar } from "./ar";
import { en, type Dictionary } from "./en";
import { fr } from "./fr";
import { he } from "./he";
import { ru } from "./ru";

export type { Dictionary };

const DICTIONARIES: Record<Locale, Dictionary> = { en, he, ru, ar, fr };

/** Server-side only: the root layout hands the active one to the client provider. */
export function getDictionary(locale: Locale): Dictionary {
  return DICTIONARIES[locale];
}
