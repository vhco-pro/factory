import { expect, test } from "bun:test";
import { acceptanceDraft } from "../src/decision-draft";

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
