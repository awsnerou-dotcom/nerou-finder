import { describe, it, expect } from "vitest";
import { renameAssistant } from "../../src/lib/assistantName.js";

describe("the platform's AI goes by its own name", () => {
  it("renames what was saved earlier, and leaves real Google services alone", () => {
    const docs = [{
      content: "Nerou Finder leverages Gemini-based AI technologies. Powered by Gemini 3.5. See Google Gemini 3.6 Flash.",
      contentAr: "تقنيات الذكاء الاصطناعي المتقدمة (جيميناي) ومحرك جيميناي 3.5.",
      summary: "Find us on Google Maps and Google Search."
    }];
    renameAssistant(docs, undefined);
    expect(docs[0]).toEqual({
      content: "Nerou Finder leverages Nerou Agent AI technologies. Powered by Nerou Agent. See Nerou Agent.",
      contentAr: "تقنيات الذكاء الاصطناعي المتقدمة (نيرو إيجنت) ومحرك نيرو إيجنت.",
      summary: "Find us on Google Maps and Google Search."
    });
  });
});
