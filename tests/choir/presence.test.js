import { test } from "node:test";
import { strict as assert } from "node:assert";
import { presence } from "../../native/composer/presence.js";

test("maps each pose to a short label", () => {
  for (const [pose, label] of [
    ["working", "Working"],
    ["waiting", "Waiting"],
    ["done", "Done"],
    ["idle", "Ready"],
  ]) {
    assert.deepEqual(presence({ pose }, []), { pose, label, detail: "" });
  }
  assert.deepEqual(presence({}, []), {
    pose: "idle",
    label: "Ready",
    detail: "",
  });
});
test("shows only current tool activity through a fixed vocabulary", () => {
  const steps = {
    role: "steps",
    steps: [
      { name: "exec_command", description: "private", arguments: "secret" },
    ],
  };
  assert.equal(
    presence({ pose: "working" }, [steps]).detail,
    "Command activity",
  );
  assert.equal(presence({ pose: "waiting" }, [steps]).detail, "");
  assert.equal(
    presence({ pose: "working" }, [steps, { role: "agent", text: "private" }])
      .detail,
    "",
  );
  const result = presence({ pose: "working" }, [
    {
      role: "steps",
      steps: [{ name: "private tool name", description: "secret" }],
    },
  ]);
  assert.equal(result.detail, "Tool activity (1)");
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("A usage stop reads as out of usage until its reset passes", () => {
  const items = (until) => [
    { role: "steps", steps: [] },
    { role: "stop", until },
  ];
  for (const until of [2000, null])
    for (const pose of ["waiting", "done", "idle"])
      assert.deepEqual(presence({ pose }, items(until), 1000), {
        pose: "idle",
        label: "Out of usage",
        detail: "",
      });
  assert.equal(presence({ pose: "waiting" }, items(500), 1000).label, "Ready");
  assert.equal(presence({ pose: "done" }, items(500), 1000).label, "Done");
  assert.equal(presence({ pose: "working" }, items(null), 1000).label, "Working");
  assert.equal(
    presence({ pose: "waiting" }, [...items(2000), { role: "you" }], 1000).label,
    "Waiting",
  );
  for (const until of [500, 2000, null])
    assert.equal(
      presence({ pose: "waiting" }, [...items(until), { role: "steps", steps: [] }], 1000).label,
      "Waiting",
    );
});
