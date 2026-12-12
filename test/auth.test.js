import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, randomToken } from "../src/auth.js";

test("hash berbeda tiap kali dan hanya cocok dengan password benar", async () => {
  const a = await hashPassword("rahasia"), b = await hashPassword("rahasia");
  assert.notEqual(a, b);
  assert.ok(!a.includes("rahasia"));
  assert.ok(await verifyPassword("rahasia", a));
  assert.ok(!(await verifyPassword("salah", a)));
});

test("token acak unik", () => assert.notEqual(randomToken(), randomToken()));
