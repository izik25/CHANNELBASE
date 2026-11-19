/** Whether a channel's language setting means Hebrew ("he", "he-IL", the legacy "iw", "Hebrew", "עברית"). */
export function isHebrewLanguage(language: string | undefined | null): boolean {
  if (!language) return false;
  const value = language.trim().toLowerCase();
  return value === "he" || value.startsWith("he-") || value.startsWith("he_") || value === "iw" || value.startsWith("hebrew") || value.includes("עברית");
}

/**
 * How to write spoken Hebrew that sounds native, for every LLM step that writes lines someone
 * will say aloud. Hebrew scripts from translation-minded models sound stiff and formal, and TTS
 * misreads digits and ambiguous unvocalized words, so these rules are explicit.
 */
export function hebrewSpeechRules(presenterGender?: "female" | "male"): string {
  const speaker = presenterGender === "male" ? "a man (masculine first-person forms: אני אומר, הייתי בטוח)" : presenterGender === "female" ? "a woman (feminine first-person forms: אני אומרת, הייתי בטוחה)" : "";
  return [
    "Write every spoken line in natural, native spoken Israeli Hebrew — the way a real Israeli creator talks on Reels, TikTok and YouTube Shorts, not written or translated Hebrew.",
    "Short sentences. Everyday words. Talk straight to the viewer. Light, current slang only where it suits the audience (no slang for young kids).",
    "Never formal or literary phrasing (no הנכם, על מנת, כמו כן, יש לציין, ברצוני) and never English sentence structure translated word for word.",
    speaker ? `The on-camera creator is ${speaker}; keep their grammatical gender consistent, and address the viewer consistently (plural אתם, or one gender throughout).` : "Keep grammatical gender consistent for the speaker and for how the viewer is addressed.",
    "Write numbers, prices, dates and percentages as Hebrew words so they are read aloud correctly (שלושים ותשעה שקלים, not 39₪).",
    "Use Hebrew words, not English ones, except brand names and terms Israelis genuinely say in English. No niqqud, except on a single word that would otherwise be misread.",
    "Title, hook and call to action are in Hebrew too.",
  ].join(" ");
}
