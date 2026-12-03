// v1.6.37: Bay Scan codes get a sourced description on the report, the PDF, and the board.
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { NO_DESCRIPTION, NO_MANUFACTURER_DESCRIPTION, codeDescription, dtcMake } from "../app/tech-board/bayscan-codes.ts";
import { buildReport } from "../app/tech-board/bayscan-report.ts";
import generic from "../app/tech-board/dtc-data/generic.json" with { type: "json" };
import gm from "../app/tech-board/dtc-data/gm.json" with { type: "json" };
import ford from "../app/tech-board/dtc-data/ford.json" with { type: "json" };
import chrysler from "../app/tech-board/dtc-data/chrysler.json" with { type: "json" };

const REPORT_10_VIN = "1GNSCBKC7FR182715";

test("build is v1.6.37 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[7-9]|[4-9]\d)$/);
});

test("generic, GM, Ford, and Chrysler descriptions come from the matching table", () => {
  assert.equal(dtcMake({ vin: REPORT_10_VIN }), "gm");
  assert.equal(codeDescription("P0420", "", { vin: REPORT_10_VIN }), "Catalyst System Efficiency Below Threshold (Bank 1)");
  assert.equal(codeDescription("P0430"), "Catalyst System Efficiency Below Threshold (Bank 2)");
  assert.equal(codeDescription("P1035", "", { vin: REPORT_10_VIN }), gm.P1035);
  assert.equal(codeDescription("B1200", "", { vin: "1FTFW1E50MFA00001" }), ford.B1200);
  assert.equal(codeDescription("P1000", "", { vehicle: "2018 Dodge Ram 1500" }), chrysler.P1000);
  assert.equal(generic.P0420.includes("Bank 1"), true);
  assert.equal(Object.hasOwn(generic, "P1035"), false);
  assert.equal(Object.hasOwn(gm, "P0420"), false);
});

test("an unknown manufacturer code is labeled, and a generic title is not borrowed", () => {
  assert.equal(codeDescription("P1FFF", "", { vin: REPORT_10_VIN }), NO_MANUFACTURER_DESCRIPTION);
  assert.equal(codeDescription("P1000"), NO_MANUFACTURER_DESCRIPTION);
  assert.equal(codeDescription("B1FFF", "", { vehicle: "2012 GMC Sierra" }), NO_MANUFACTURER_DESCRIPTION);
  assert.equal(codeDescription("P0FFF"), NO_DESCRIPTION);
  assert.equal(codeDescription("not a code"), NO_DESCRIPTION);
});

test("a failure-type suffix matches the base code and adds the ISO 14229 name", () => {
  assert.equal(
    codeDescription("P0123-04"),
    "Throttle/Pedal Position Sensor/Switch A Circuit High — System Internal Failure",
  );
  assert.equal(
    codeDescription("B1FFF-1A", "", { vin: "1FAHP2F85G1000001" }),
    `${NO_MANUFACTURER_DESCRIPTION} — Circuit Resistance Below Threshold`,
  );
  assert.equal(codeDescription("P0420-ZZ"), "Catalyst System Efficiency Below Threshold (Bank 1)");
  assert.equal(codeDescription("P0301", "Tool text"), "Tool text");
});

test("report 10 names both catalyst codes from the Chevrolet VIN", () => {
  const report = buildReport({
    deviceId: "bay1", vin: REPORT_10_VIN, odometer: 98000, protocol: "ISO15765", scannedAt: "2026-12-02T15:00:00Z",
    battery: 12.4, milOn: true, readinessSummary: "",
    modules: [{ name: "ECM", addr: "7E0", codes: [
      { code: "P0420", status: "stored", desc: "" },
      { code: "P0430", status: "confirmed", desc: "" },
    ] }],
  }, { scanId: 10, vehicle: "2015 Chevrolet Tahoe" });
  assert.equal(report.modules[0].codes[0].description, "Catalyst System Efficiency Below Threshold (Bank 1)");
  assert.equal(report.modules[0].codes[1].description, "Catalyst System Efficiency Below Threshold (Bank 2)");
});
