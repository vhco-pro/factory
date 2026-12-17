import { expect, test } from "bun:test";
import { acceptanceDraft, holdAcceptanceDraft } from "../src/decision-draft";

const repo = "https://github.com/example/work";
const question = {
  id: "question-1", sessionId: null, target: null, channel: null,
  title: "Revised scratch placement scope awaits acceptance at local `90e3aa78`.",
  reason: "Revised scratch placement scope awaits acceptance at local `90e3aa78`. Advisory R-5 at `5f78e823` covered cold policy bootstrap.",
  source: repo + "/issues/318", options: [],
};

test("a draft uses the exact acceptance revision from the issue without guessing from review context", () => {
  expect(acceptanceDraft(question, repo)).toMatchObject({ revision: "90e3aa78", address: question.source });
  expect(acceptanceDraft({ ...question, reason: "Revised scope at `b0e69713` awaits owner acceptance" }, repo)).toBeUndefined();
  expect(acceptanceDraft({ ...question, source: "https://github.com/example/other/issues/318" }, repo)).toBeUndefined();
  expect(acceptanceDraft({ ...question, options: [{ id: "go", label: "Go", detail: "Recorded", reply: "go" }] }, repo)).toBeUndefined();
});

test("acceptance drafts use the exact issue and current revision for requests and reviewed holds", () => {
  const prompt = `[#318](${question.source}) accept the revised application at ` + "`95fd34a9`. R-2 reviewed `64a43597`.";
  expect(acceptanceDraft({ ...question, title: prompt, reason: prompt }, repo)?.revision).toBe("95fd34a9");
  expect(acceptanceDraft({ ...question, title: prompt, reason: prompt, targetRevision: "64a43597" }, repo)).toBeUndefined();
  const foreign = prompt.replace("/example/work/", "/example/foreign/");
  expect(acceptanceDraft({ ...question, title: foreign, reason: foreign }, repo)).toBeUndefined();
  const hold = { number: 168, title: "Measurement", sessionId: "work", next: "reviewed draft 89e772f6 awaits acceptance. R-9 targeted 8211fd79." };
  expect(holdAcceptanceDraft(hold, repo)).toMatchObject({ address: repo + "/issues/168", revision: "89e772f6" });
  expect(holdAcceptanceDraft({ ...hold, next: "awaits acceptance after reviewing 89e772f6" }, repo)).toBeUndefined();
});
