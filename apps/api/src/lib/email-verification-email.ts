import { actionEmail, type ActionEmailText, type EmailLocale } from "./password-reset-email.js";

/** The "confirm your email" message sent at sign-up, in the five languages the web app speaks. */
const TEXT: Record<EmailLocale, ActionEmailText> = {
  en: {
    subject: "Confirm your email for ChannelBase",
    intro: "Welcome to ChannelBase! Confirm this is your email address to start building your channel. The link expires in 2 days.",
    button: "Confirm my email",
    ignore: "If you didn't create a ChannelBase account, you can ignore this email.",
    dir: "ltr",
  },
  he: {
    subject: "אישור כתובת המייל שלכם ב-ChannelBase",
    intro: "ברוכים הבאים ל-ChannelBase! אשרו שזו כתובת המייל שלכם כדי להתחיל לבנות את הערוץ. הקישור תקף ליומיים.",
    button: "אישור המייל שלי",
    ignore: "אם לא פתחתם חשבון ב-ChannelBase, אפשר להתעלם מהמייל.",
    dir: "rtl",
  },
  ru: {
    subject: "Подтвердите e-mail для ChannelBase",
    intro: "Добро пожаловать в ChannelBase! Подтвердите, что это ваш адрес, чтобы начать создавать канал. Ссылка действует 2 дня.",
    button: "Подтвердить e-mail",
    ignore: "Если вы не создавали аккаунт ChannelBase, просто проигнорируйте это письмо.",
    dir: "ltr",
  },
  ar: {
    subject: "أكّد بريدك الإلكتروني في ChannelBase",
    intro: "مرحبًا بك في ChannelBase! أكّد أن هذا بريدك الإلكتروني لتبدأ في بناء قناتك. تنتهي صلاحية الرابط خلال يومين.",
    button: "تأكيد بريدي الإلكتروني",
    ignore: "إذا لم تنشئ حسابًا في ChannelBase، يمكنك تجاهل هذه الرسالة.",
    dir: "rtl",
  },
  fr: {
    subject: "Confirmez votre e-mail pour ChannelBase",
    intro: "Bienvenue sur ChannelBase ! Confirmez qu'il s'agit bien de votre adresse pour commencer à créer votre chaîne. Le lien expire dans 2 jours.",
    button: "Confirmer mon e-mail",
    ignore: "Si vous n'avez pas créé de compte ChannelBase, ignorez cet e-mail.",
    dir: "ltr",
  },
};

export function emailVerificationEmail(locale: EmailLocale, link: string) {
  return actionEmail(TEXT[locale], link);
}
