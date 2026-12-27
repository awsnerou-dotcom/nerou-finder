import { describe, it, expect } from "vitest";
import { parseListingText } from "../../src/lib/listingFromText.js";
import { aboutWhich, accountForPhone, adsIn, bareNumber, commandOf, isNewAd, linkCodeIn } from "../../src/lib/whatsappListing.js";

const isAd = (s: string) => isNewAd(parseListingText(s));

describe("reading what was sent", () => {
  it("cuts several ads apart however they are separated, and never cuts one ad in two", () => {
    const a = "شقة للايجار 6000 ريال", b = "فيلا للبيع 3 مليون ريال";
    expect(adsIn(`${a}\n\n${b}`, isAd)).toEqual([a, b]);
    expect(adsIn(`${a}\n---\n${b}`, isAd)).toEqual([a, b]);
    expect(adsIn(`${a}\n${b}`, isAd)).toEqual([a, b]);
    const long = "شقة للايجار\nفي لوسيل\n\nغرفتين ومفروشة\nالسعر 8000 ريال";
    expect(adsIn(long, isAd)).toEqual([long]);
    expect(adsIn(`مرحبا\n\n${a}\n\nللتواصل\n\n${b}`, isAd)).toEqual([`مرحبا\n${a}\nللتواصل`, b]);
  });

  it("knows a command only when it is the whole message", () => {
    expect(commandOf("نشر")).toEqual({ cmd: "publish" });
    expect(commandOf("Publish all")).toEqual({ cmd: "publish", which: "all" });
    expect(commandOf("حذف 2")).toEqual({ cmd: "delete", which: 2 });
    expect(commandOf("إلغاء الكل")).toEqual({ cmd: "delete", which: "all" });
    expect(commandOf("أضف")).toEqual({ cmd: "add" });
    expect(commandOf("شقة للبيع نشر")).toBeNull();
  });

  it("reads which listing a message is about, a bare number, and a link code", () => {
    expect(aboutWhich("2: 120 متر")).toEqual({ which: 2, rest: "120 متر" });
    expect(aboutWhich("120 متر")).toEqual({ rest: "120 متر" });
    expect(bareNumber("٨٠٠٠")).toBe(8000);
    expect(bareNumber("12,500")).toBe(12500);
    expect(bareNumber("8 الف")).toBe(8000);
    expect(bareNumber("120 متر")).toBeUndefined();
    expect(linkCodeIn("NEROU 482913")).toBe("482913");
    expect(linkCodeIn("nerou-4829130")).toBeNull();
  });

  it("recognises the one account registered with a number, and nobody when two share it", () => {
    const users = [
      { id: "a", role: "AGENT", phone: "5511 2233" },
      { id: "b", role: "AGENCY_ADMIN", whatsapp: "+974 6611 2233" },
      { id: "c", role: "REGISTERED", phone: "7711 2233" },
      { id: "d", role: "AGENT", phone: "+97444112233" },
      { id: "e", role: "AGENT", whatsapp: "4411 2233" }
    ];
    expect(accountForPhone(users, "97455112233")).toMatchObject({ id: "a" });
    expect(accountForPhone(users, "97466112233")).toMatchObject({ id: "b" });
    expect(accountForPhone(users, "97477112233")).toBe("none");
    expect(accountForPhone(users, "97444112233")).toBe("many");
    expect(accountForPhone(users, "")).toBe("none");
  });
});
