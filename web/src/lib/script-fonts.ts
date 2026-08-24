export const SCRIPT_FONTS = [
  {
    id: "dancing-script",
    label: "Dancing Script (cursive)",
    css: '"Dancing Script", "Segoe Script", "Snell Roundhand", cursive',
    googleFamily: "Dancing Script",
    weight: 700,
  },
  {
    id: "great-vibes",
    label: "Great Vibes (cursive)",
    css: '"Great Vibes", "Segoe Script", cursive',
    googleFamily: "Great Vibes",
    weight: 400,
  },
  {
    id: "allura",
    label: "Allura (cursive)",
    css: '"Allura", "Segoe Script", cursive',
    googleFamily: "Allura",
    weight: 400,
  },
  {
    id: "pacifico",
    label: "Pacifico (cursive)",
    css: '"Pacifico", "Segoe Script", cursive',
    googleFamily: "Pacifico",
    weight: 400,
  },
  {
    id: "georgia",
    label: "Georgia",
    css: 'Georgia, "Times New Roman", serif',
    weight: 400,
  },
  {
    id: "times",
    label: "Times New Roman",
    css: '"Times New Roman", Times, serif',
    weight: 400,
  },
  {
    id: "arial",
    label: "Arial",
    css: "Arial, Helvetica, sans-serif",
    weight: 400,
  },
] as const;

export type ScriptFontId = (typeof SCRIPT_FONTS)[number]["id"];

export const DEFAULT_SIGN_FONT_ID: ScriptFontId = "dancing-script";

export const CURSIVE_FONT_STACK = SCRIPT_FONTS[0].css;

const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Allura&family=Dancing+Script:wght@400;700&family=Great+Vibes&family=Pacifico&display=swap";

let fontLoadPromise: Promise<void> | null = null;

export function getScriptFont(id: string): (typeof SCRIPT_FONTS)[number] {
  return SCRIPT_FONTS.find((font) => font.id === id) ?? SCRIPT_FONTS[0];
}

export function isScriptFontId(value: string): value is ScriptFontId {
  return SCRIPT_FONTS.some((font) => font.id === value);
}

export function isSignKind(kind: string): boolean {
  return kind === "signature" || kind === "initials";
}

export function loadScriptFonts(): Promise<void> {
  if (fontLoadPromise) {
    return fontLoadPromise;
  }

  fontLoadPromise = new Promise((resolve) => {
    const finish = (): void => {
      const loads = SCRIPT_FONTS.flatMap((font) => {
        if (!("googleFamily" in font) || !font.googleFamily) {
          return [];
        }
        return [document.fonts.load(`${font.weight} 64px "${font.googleFamily}"`)];
      });

      void Promise.allSettled(loads).then(() => {
        void document.fonts.ready.then(() => resolve());
      });
    };

    if (document.querySelector('link[data-script-fonts="true"]')) {
      finish();
      return;
    }

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = GOOGLE_FONTS_URL;
    link.dataset.scriptFonts = "true";
    link.onload = finish;
    link.onerror = () => resolve();
    document.head.appendChild(link);
  });

  return fontLoadPromise;
}
