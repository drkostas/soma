import { describe, expect, it } from "vitest";
import { extractGarminTicket } from "./garmin-ticket";

describe("extractGarminTicket", () => {
  it("takes the ticket out of the address Garmin's page ends on", () => {
    expect(extractGarminTicket("https://sso.garmin.com/sso/embed?ticket=ST-0123456-AbCdEf-cas")).toBe(
      "ST-0123456-AbCdEf-cas",
    );
    expect(extractGarminTicket("  https://sso.garmin.com/sso/embed?a=1&ticket=ST-9-x&b=2#top ")).toBe("ST-9-x");
  });

  it("accepts a bare ticket", () => {
    expect(extractGarminTicket("ST-0123456-AbCdEf-cas")).toBe("ST-0123456-AbCdEf-cas");
  });

  it("decodes an encoded ticket", () => {
    expect(extractGarminTicket("https://sso.garmin.com/sso/embed?ticket=ST%2D42%2Dabc")).toBe("ST-42-abc");
  });

  it("refuses anything that is not a ticket", () => {
    for (const raw of ["", "https://sso.garmin.com/sso/embed", "TGT-123", "ST-", "ST-abc def", "?ticket=%E0%A4%A", "ST-a<script>"]) {
      expect(extractGarminTicket(raw)).toBeNull();
    }
  });
});
