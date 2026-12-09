import { describe, it, expect } from "vitest";
import { pickPages, classify, quoteFound, schemaFacts, textFacts, mergeFacts, normValue, type RawFact } from "./extract";

describe("Seitenauswahl", () => {
  it("erkennt Impressum, Kontakt, Produkte und Sprachversionen", () => {
    expect(classify("https://x.at/impressum/").kind).toBe("impressum");
    expect(classify("https://x.at/kontakt").kind).toBe("contact");
    expect(classify("https://x.at/produkte/cr15/").kind).toBe("product");
    expect(classify("https://x.at/produkte/").kind).toBe("products");
    expect(classify("https://x.at/datenschutz/").score).toBeLessThan(0);
  });
  it("bevorzugt die Hauptsprache und begrenzt Fremdsprachen", () => {
    const urls = ["/", "/impressum/", "/en/imprint/", "/kontakt/", "/datenschutz/", "/produkte/cr15/", "/en/products/cr15/", "/blog/hallo/"].map((p) => ({ url: `https://x.at${p}` }));
    const out = pickPages(urls, "de").map((p) => new URL(p.url).pathname);
    expect(out[0]).toBe("/impressum/");
    expect(out).not.toContain("/datenschutz/");
    expect(out).not.toContain("/blog/hallo/");
    expect(out.indexOf("/en/imprint/")).toBeGreaterThan(out.indexOf("/kontakt/"));
  });
});

describe("Belegprüfung", () => {
  const text = "Der Crusher CR15 hat eine Arbeitsbreite von 1.500 mm und benötigt 140–500 PS.";
  it("akzeptiert wörtliche Zitate, auch mit anderen Leerzeichen und Anführungszeichen", () => {
    expect(quoteFound("Arbeitsbreite von  1.500 mm", text)).toBe(true);
    expect(quoteFound("„benötigt 140–500 PS“", text)).toBe(true);
    expect(quoteFound("Der Crusher CR15 hat … benötigt 140–500 PS", text)).toBe(true);
  });
  it("verwirft erfundene Zitate", () => {
    expect(quoteFound("Arbeitsbreite von 1.800 mm", text)).toBe(false);
    expect(quoteFound("ab", text)).toBe(false);
  });
});

describe("Schema.org und Impressum", () => {
  it("liest Organisation aus @graph", () => {
    const f = schemaFacts([{ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "X" }, { "@type": "Organization", name: "PTH Products", telephone: "+43 3857 2160", address: { "@type": "PostalAddress", streetAddress: "Hauptstraße 1", postalCode: "8692", addressLocality: "Neuberg an der Mürz", addressCountry: "AT" } }] }], "https://x.at/");
    expect(f.find((x) => x.label === "Firmenname")?.value).toBe("PTH Products");
    expect(f.find((x) => x.label === "Adresse")?.value).toBe("Hauptstraße 1, 8692 Neuberg an der Mürz, AT");
    expect(f.find((x) => x.label === "Telefon")?.value).toBe("+43 3857 2160");
  });
  it("findet UID, Firmenbuch, Kontaktlinks und Social-Profile", () => {
    const html = `<a href="mailto:office@pth.at">Mail</a><a href="tel:+4338572160">Tel</a><a href="https://www.facebook.com/pthproducts/">FB</a><a href="https://www.facebook.com/sharer.php?u=x">teilen</a>`;
    const text = "PTH Products GmbH, UID: ATU 12345678, FN 123456a, Firmenbuchgericht: Landesgericht Leoben, Tel …";
    const f = textFacts(html, text, "https://x.at/impressum/");
    const v = (l: string) => f.find((x) => x.label === l)?.value;
    expect(v("UID-Nummer")).toBe("ATU12345678");
    expect(v("Firmenbuchnummer")).toBe("FN 123456A");
    expect(v("Firmenbuchgericht")).toBe("Landesgericht Leoben");
    expect(v("E-Mail")).toBe("office@pth.at");
    expect(v("Facebook")).toBe("https://facebook.com/pthproducts");
    expect(f.filter((x) => x.label === "Facebook")).toHaveLength(1);
  });
});

describe("Zusammenführen", () => {
  const raw = (label: string, value: string, url: string): RawFact => ({ group: "Produkte", label, value, url, quote: value, via: "ai" });
  it("fasst gleiche Werte zusammen und markiert Widersprüche", () => {
    const out = mergeFacts([
      raw("CR200 – Leistung", "140–500 PS", "https://x.at/a"),
      raw("CR200 – Leistung", "140 - 500 PS", "https://x.at/b"),
      raw("CR200 – Leistung", "550 PS", "https://x.at/en/c"),
      raw("CR15 – Arbeitsbreite", "1.500 mm", "https://x.at/a"),
    ]);
    const cr = out.find((x) => x.label === "CR200 – Leistung")!;
    expect(cr.sources).toEqual(["https://x.at/a", "https://x.at/b"]);
    expect(cr.alternatives).toEqual([{ value: "550 PS", sources: ["https://x.at/en/c"], quote: "550 PS" }]);
    expect(out.find((x) => x.label === "CR15 – Arbeitsbreite")!.alternatives).toEqual([]);
  });
  it("wertet mehrere E-Mail-Adressen nicht als Widerspruch", () => {
    const out = mergeFacts([{ ...raw("E-Mail", "a@x.at", "u"), group: "Kontakt" }, { ...raw("E-Mail", "b@x.at", "u"), group: "Kontakt" }]);
    expect(out).toHaveLength(2);
    expect(out.every((x) => !x.alternatives.length)).toBe(true);
  });
  it("vergleicht Telefonnummern nur nach Ziffern", () => {
    expect(normValue("+43 3857 2160", "Telefon")).toBe(normValue("03857/2160", "Telefon"));
  });
});
