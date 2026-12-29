import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  writeFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { join, basename, dirname } from "node:path";
import { swiftCache, temporary } from "../tidy/temporary.js";
test(
  "Private image snapshots reject links and protect unsent drafts during cleanup",
  { skip: process.platform !== "darwin" },
  () => {
    const folder = realpathSync(
      temporary("chorale-image-check"),
    );
    const helper = join(folder, "snapshot");
    execFileSync("/usr/bin/swiftc", [
      "-module-cache-path",
      swiftCache,
      "native/composer/Screenshot.swift",
      "-o",
      helper,
    ]);
    const input = join(folder, "fixture.png");
    writeFileSync(
      input,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const run = (...args) =>
      spawnSync(helper, args, {
        env: { ...process.env, TMPDIR: folder + "/" },
        encoding: "utf8",
      });
    const view = run("preview", input);
    assert.equal(view.status, 0, view.stderr);
    const [file, ratio] = view.stdout.trim().split("\n");
    assert.equal(Number(ratio), 1);
    assert.equal(statSync(join(folder, ".reader", file)).mode & 0o777, 0o600);
    assert.equal(existsSync(join(folder, "chorale-images")), false);
    const saved = run("file", input);
    assert.equal(saved.status, 0, saved.stderr);
    const path = saved.stdout.trim();
    assert.equal(dirname(path), join(folder, "chorale-images"));
    const preview = join(folder, ".thumbs", basename(path));
    assert.equal(run("check", path).status, 0);
    assert.equal(run("check", input).status, 1);
    const link = join(
      dirname(path),
      "98765432-1234-1234-1234-123456789abc.png",
    );
    symlinkSync(path, link);
    assert.equal(run("check", link).status, 1);
    assert.equal(run("file", link).status, 1);
    for (const file of [path, preview]) {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
      utimesSync(file, 1, 1);
    }
    assert.equal(run("file", input, "--keep", basename(path)).status, 0);
    assert.ok(existsSync(path) && existsSync(preview));
    assert.equal(run("file", input).status, 0);
    assert.ok(!existsSync(path) && !existsSync(preview));
  },
);
