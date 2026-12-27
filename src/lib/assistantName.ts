// The platform's AI goes by its own name on every screen and page: the company behind the model is not named. Content that was saved
// with that name before (legal pages, help articles, press releases) is renamed as it is loaded.

const EN = /(?:Google(?:'s)?\s+)?Gemini(?:-based)?(?:\s*\d+(?:\.\d+)?)?(?:[\s-]+(?:Flash(?:-Lite)?|Pro\b))?/gi;
const AR = /(?:(?:جوجل|قوقل|غوغل)\s+)?(?:جيميناي|جيميني|جيمناي)(?:\s*\d+(?:\.\d+)?)?/g;
const FIELDS = ["title", "titleAr", "summary", "summaryAr", "content", "contentAr"];

export const withAssistantName = (text: string): string => text.replace(EN, "Nerou Agent").replace(AR, "نيرو إيجنت");

export function renameAssistant(...collections: (object[] | undefined)[]): void {
  for (const item of collections.flatMap(c => c ?? []) as Record<string, unknown>[]) {
    for (const field of FIELDS) {
      const value = item[field];
      if (typeof value === "string") item[field] = withAssistantName(value);
    }
  }
}
