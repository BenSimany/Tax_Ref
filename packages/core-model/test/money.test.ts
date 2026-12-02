import { describe, expect, it } from "vitest";
import {
  add,
  agorot,
  applyBps,
  applyQuarterPoints,
  atLeastZero,
  bps,
  formatShekels,
  isHalfShekel,
  MoneyError,
  parseAmount,
  pointsToQuarters,
  pointsToTwelfths,
  applyTwelfthPoints,
  shekels,
  sub,
  toDisplayShekels,
  toExactString,
} from "../src/money.js";

describe("construction", () => {
  it("builds from agorot and shekels", () => {
    expect(toExactString(agorot(12345))).toBe("123.45");
    expect(toExactString(shekels(84120))).toBe("84120.00");
  });

  it("rejects non-integers", () => {
    expect(() => agorot(1.5)).toThrow(MoneyError);
    expect(() => shekels(0.5)).toThrow(MoneyError);
  });
});

describe("arithmetic", () => {
  it("adds and subtracts exactly", () => {
    expect(toExactString(add(shekels(70000), shekels(50000)))).toBe("120000.00");
    expect(toExactString(sub(shekels(9000), agorot(690120)))).toBe("2098.80");
  });

  it("applies basis points truncating towards zero", () => {
    // 84,120 x 10%
    expect(toExactString(applyBps(shekels(84120), bps(1000)))).toBe("8412.00");
    // 35,880 x 14% = 5,023.20 exactly
    expect(toExactString(applyBps(shekels(35880), bps(1400)))).toBe("5023.20");
    // 1 agora x 50% truncates to zero rather than rounding up
    expect(toExactString(applyBps(agorot(1), bps(5000)))).toBe("0.00");
  });

  it("clamps tax after credits at zero", () => {
    expect(toExactString(atLeastZero(sub(shekels(100), shekels(500))))).toBe("0.00");
  });

  it("multiplies credit points by quarters", () => {
    // 2.25 points at 2,904 a point = 6,534
    expect(toExactString(applyQuarterPoints(shekels(2904), 9))).toBe("6534.00");
    // 2.75 points = 7,986
    expect(toExactString(applyQuarterPoints(shekels(2904), 11))).toBe("7986.00");
  });

  it("multiplies credit points by twelfths, which is what section 39A needs", () => {
    // Eight entitled months at a sixth of a point each, at the 2025 point value.
    // The official simulator returns exactly 3,872 for this case.
    expect(toExactString(applyTwelfthPoints(shekels(2904), 16))).toBe("3872.00");
    // A full year of entitlement is two points.
    expect(toExactString(applyTwelfthPoints(shekels(2904), 24))).toBe("5808.00");
    // Short service: eight months at a twelfth.
    expect(toExactString(applyTwelfthPoints(shekels(2904), 8))).toBe("1936.00");
    // 2.25 resident points still come out the same as through quarters.
    expect(toExactString(applyTwelfthPoints(shekels(2904), 27))).toBe("6534.00");
  });

  it("converts points to twelfths and rejects anything off a twelfth", () => {
    expect(pointsToTwelfths(2.25)).toBe(27);
    expect(pointsToTwelfths(1 / 3)).toBe(4);
    expect(pointsToTwelfths(0)).toBe(0);
    expect(() => pointsToTwelfths(1 / 7)).toThrow(MoneyError);
  });

  it("converts points to quarters and rejects anything off a quarter", () => {
    expect(pointsToQuarters(2.25)).toBe(9);
    expect(pointsToQuarters(4.5)).toBe(18);
    expect(pointsToQuarters(0)).toBe(0);
    expect(() => pointsToQuarters(1 / 3)).toThrow(MoneyError);
  });
});

describe("parseAmount", () => {
  it("reads amounts as printed on Israeli tax documents", () => {
    expect(toExactString(parseAmount("120,000"))).toBe("120000.00");
    expect(toExactString(parseAmount("13,435.20"))).toBe("13435.20");
    expect(toExactString(parseAmount("9000"))).toBe("9000.00");
    expect(toExactString(parseAmount("₪ 1,234.5"))).toBe("1234.50");
    expect(toExactString(parseAmount("0"))).toBe("0.00");
  });

  it("reads negatives in every printed form", () => {
    expect(toExactString(parseAmount("-2,098.80"))).toBe("-2098.80");
    expect(toExactString(parseAmount("2,098.80-"))).toBe("-2098.80");
    expect(toExactString(parseAmount("(2,098.80)"))).toBe("-2098.80");
  });

  it("strips the RTL marks that PDF extraction leaves behind", () => {
    expect(toExactString(parseAmount("‫120,000‬"))).toBe("120000.00");
  });

  it("refuses anything it cannot read exactly", () => {
    // A misread amount is the worst failure this tool can have, so these all throw.
    for (const bad of ["", "abc", "12,34", "1,0000", "12.345", "1.2.3", "--5", ",500"]) {
      expect(() => parseAmount(bad), bad).toThrow(MoneyError);
    }
  });

  it("does not confuse zero with missing", () => {
    // parseAmount("0") succeeds; absence is the caller's concern, not a zero.
    expect(toExactString(parseAmount("0.00"))).toBe("0.00");
  });
});

describe("display", () => {
  it("rounds to whole shekels half away from zero", () => {
    expect(toDisplayShekels(agorot(1343520))).toBe(13435);
    expect(toDisplayShekels(agorot(690120))).toBe(6901);
    expect(toDisplayShekels(agorot(209880))).toBe(2099);
    expect(toDisplayShekels(agorot(-209880))).toBe(-2099);
  });

  it("flags the half shekel case that is not yet verified against the simulator", () => {
    expect(isHalfShekel(agorot(1050))).toBe(true);
    expect(isHalfShekel(agorot(1049))).toBe(false);
    expect(isHalfShekel(agorot(-1050))).toBe(true);
  });

  it("formats for the Hebrew interface", () => {
    expect(formatShekels(agorot(1343520))).toBe("13,435 ש״ח");
  });
});
