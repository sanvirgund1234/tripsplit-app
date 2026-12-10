import { describe, expect, it } from "vitest";
import { bookingLinks, parseStays } from "./places";

const center = { lat: 25.79, lon: -80.13, label: "Miami Beach" };

describe("parseStays", () => {
  it("keeps named lodging, classifies it, dedupes and sorts by distance", () => {
    const stays = parseStays([
      { type: "node", id: 1, lat: 25.80, lon: -80.13, tags: { tourism: "hotel", name: "Far Hotel", stars: "4", website: "far.example" } },
      { type: "way", id: 2, center: { lat: 25.791, lon: -80.13 }, tags: { leisure: "resort", name: "Near Resort" } },
      { type: "node", id: 3, lat: 25.791, lon: -80.13, tags: { leisure: "resort", name: "near resort" } },
      { type: "node", id: 4, lat: 25.79, lon: -80.13, tags: { tourism: "hotel" } },
      { type: "node", id: 5, lat: 25.79, lon: -80.13, tags: { tourism: "museum", name: "Not a stay" } },
    ], center);
    expect(stays.map((s) => s.name)).toEqual(["Near Resort", "Far Hotel"]);
    expect(stays[0].kind).toBe("resort");
    expect(stays[1].stars).toBe(4);
    expect(stays[1].website).toBe("https://far.example");
    expect(stays[1].distanceKm).toBeGreaterThan(1);
  });

  it("adds trip dates to the booking link only when both are given", () => {
    const [s] = parseStays([{ type: "node", id: 1, lat: 25.8, lon: -80.13, tags: { tourism: "hotel", name: "A" } }], center);
    expect(bookingLinks(s, "Miami", "2027-01-10", "2027-01-13").booking).toContain("checkin=2027-01-10&checkout=2027-01-13");
    expect(bookingLinks(s, "Miami", "2027-01-10").booking).not.toContain("checkin");
  });
});

describe("photonToOsm", () => {
  it("maps Photon features so parseStays can read them", async () => {
    const { photonToOsm } = await import("./places");
    const stays = parseStays(photonToOsm([
      { geometry: { coordinates: [-80.13, 25.791] }, properties: { osm_type: "W", osm_id: "9", osm_key: "tourism", osm_value: "hotel", name: "Hotel Victor", housenumber: "1144", street: "Ocean Drive", city: "Miami Beach" } },
      { geometry: { coordinates: [-80.13, 25.792] }, properties: { osm_type: "N", osm_id: "10", osm_key: "leisure", osm_value: "resort", name: "Eden Roc" } },
    ]), center);
    expect(stays.map((s) => [s.name, s.kind])).toEqual([["Hotel Victor", "hotel"], ["Eden Roc", "resort"]]);
    expect(stays[0].address).toBe("1144 Ocean Drive, Miami Beach");
  });
});
