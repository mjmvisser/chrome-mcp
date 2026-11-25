import { expect, test } from "@playwright/test";
import { StdoutChecker } from "./stdout-check.js";

// Checker for MS-3. These tests show that the check fails on a bad line.

test("stdout-check: JSON-RPC lines pass, also when split over chunks", () => {
  const checker = new StdoutChecker();
  checker.feed('{"jsonrpc":"2.0","id":1,"result":{}}\n{"jsonrpc":"2.0","meth');
  checker.feed('od":"notifications/initialized"}\r\n');
  checker.end();
  expect(checker.violations).toEqual([]);
});

test("stdout-check: a stray line fails", () => {
  const checker = new StdoutChecker();
  checker.feed('{"jsonrpc":"2.0","id":1,"result":{}}\nx\n');
  expect(checker.violations).toHaveLength(1);
  expect(checker.violations[0]).toContain("not JSON");
});

test("stdout-check: JSON that is not JSON-RPC fails", () => {
  const checker = new StdoutChecker();
  checker.feed('{"id":1}\n[]\n42\nnull\n\n');
  expect(checker.violations).toHaveLength(5);
});

test("stdout-check: bytes without a final newline fail at the end", () => {
  const checker = new StdoutChecker();
  checker.feed('{"jsonrpc":"2.0"}');
  checker.end();
  expect(checker.violations).toHaveLength(1);
});
