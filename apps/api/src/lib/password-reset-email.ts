/** The "reset your password" email in the five languages the web app speaks. */
export const EMAIL_LOCALES = ["en", "he", "ru", "ar", "fr"] as const;
export type EmailLocale = (typeof EMAIL_LOCALES)[number];

/** The copy of a one-button email (reset link, confirm link). */
export interface ActionEmailText {
  subject: string;
  intro: string;
  button: string;
  ignore: string;
  dir: "ltr" | "rtl";
}

const TEXT: Record<EmailLocale, ActionEmailText> = {
  en: {
    subject: "Reset your ChannelBase password",
    intro: "We received a request to reset the password for your ChannelBase account. This link works once and expires in 1 hour.",
    button: "Set a new password",
    ignore: "If you didn't ask for this, you can ignore this email. Your password stays the same.",
    dir: "ltr",
  },
  he: {
    subject: "איפוס הסיסמה שלכם ב-ChannelBase",
    intro: "קיבלנו בקשה לאפס את הסיסמה של החשבון שלכם ב-ChannelBase. הקישור עובד פעם אחת ותקף לשעה.",
    button: "קביעת סיסמה חדשה",
    ignore: "אם לא ביקשתם את זה, אפשר להתעלם מהמייל. הסיסמה שלכם לא תשתנה.",
    dir: "rtl",
  },
  ru: {
    subject: "Сброс пароля ChannelBase",
    intro: "Мы получили запрос на сброс пароля для вашего аккаунта ChannelBase. Ссылка срабатывает один раз и действует 1 час.",
    button: "Задать новый пароль",
    ignore: "Если вы не запрашивали сброс, просто проигнорируйте это письмо. Пароль не изменится.",
    dir: "ltr",
  },
  ar: {
    subject: "إعادة تعيين كلمة مرور ChannelBase",
    intro: "تلقّينا طلبًا لإعادة تعيين كلمة مرور حسابك في ChannelBase. يعمل هذا الرابط مرة واحدة وتنتهي صلاحيته خلال ساعة.",
    button: "تعيين كلمة مرور جديدة",
    ignore: "إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة. ستبقى كلمة مرورك كما هي.",
    dir: "rtl",
  },
  fr: {
    subject: "Réinitialisez votre mot de passe ChannelBase",
    intro: "Nous avons reçu une demande de réinitialisation du mot de passe de votre compte ChannelBase. Ce lien ne fonctionne qu'une fois et expire dans 1 heure.",
    button: "Choisir un nouveau mot de passe",
    ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail. Votre mot de passe ne changera pas.",
    dir: "ltr",
  },
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function passwordResetEmail(locale: EmailLocale, link: string) {
  return actionEmail(TEXT[locale], link);
}

/** Renders a branded email with one button leading to `link`, as HTML and plain text. */
export function actionEmail(t: ActionEmailText, link: string) {
  const href = escapeHtml(link);
  const html = `<!doctype html><html dir="${t.dir}"><body style="margin:0;padding:24px;background:#f6f6fb;font-family:Arial,Helvetica,sans-serif;color:#1c1c28">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px;text-align:${t.dir === "rtl" ? "right" : "left"}" dir="${t.dir}">
<tr><td style="font-size:20px;font-weight:bold;padding-bottom:16px">ChannelBase</td></tr>
<tr><td style="font-size:15px;line-height:22px;padding-bottom:24px">${escapeHtml(t.intro)}</td></tr>
<tr><td style="padding-bottom:24px"><a href="${href}" style="display:inline-block;background:#6d34f4;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${escapeHtml(t.button)}</a></td></tr>
<tr><td style="font-size:12px;line-height:18px;color:#6b6b80;word-break:break-all;padding-bottom:16px" dir="ltr">${href}</td></tr>
<tr><td style="font-size:13px;line-height:20px;color:#6b6b80">${escapeHtml(t.ignore)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${t.intro}\n\n${t.button}: ${link}\n\n${t.ignore}\n\nChannelBase`;
  return { subject: t.subject, html, text };
}
