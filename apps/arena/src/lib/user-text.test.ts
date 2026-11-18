import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UserText } from "../components/UserText";
import { Meter } from "../components/Meter";
import { cleanText, quoteText } from "./user-text";

test("cleanText: an override no longer shows the text reversed", () => {
  assert.equal(cleanText("‮Reach 1400!"), "Reach 1400!");
  assert.equal(cleanText("‫حل 5 مسائل‬"), "حل 5 مسائل");
  assert.equal(cleanText("⁧DP⁩ و graphs"), "DP و graphs");
});

test("cleanText: stray direction marks go, so dir=auto reads the first real letter", () => {
  assert.equal(cleanText("‏Reach 1400!"), "Reach 1400!");
  assert.equal(cleanText("‎حل؜ 5"), "حل 5");
});

test("cleanText: keeps Arabic, English, mixed text, emoji and joiners", () => {
  for (const s of ["حل خمس مسائل في البرمجة الديناميكية.", "Upsolve every Div. 2 بعد كل مسابقة", "1950A ثم 1950B", "👨‍💻 graphs", "می‌خواهم"]) assert.equal(cleanText(s), s);
  assert.equal(cleanText("  hi  "), "hi");
});

test("quoteText: isolates member text inside an English sentence", () => {
  assert.equal(`Delete the goal ${quoteText("‮هدف")}?`, 'Delete the goal "⁨هدف⁩"?');
});

test("UserText and Meter labels set their own direction and drop stored overrides", () => {
  assert.equal(renderToStaticMarkup(createElement(UserText, { text: "‮حل 5 مسائل" })), '<p dir="auto">حل 5 مسائل</p>');
  assert.equal(renderToStaticMarkup(createElement(UserText, { text: "DP", as: "span", className: "x" })), '<span dir="auto" class="x">DP</span>');
  assert.match(renderToStaticMarkup(createElement(Meter, { label: "حل 5 مسائل", value: 1, max: 5 })), /<span dir="auto" class="font-semibold">حل 5 مسائل<\/span>/);
});
