"""Offline chat adapter for the local Fermion 0.3.40 runtime."""
import json
import os
import signal
import sys

# run.js stops her sooner. This is for when the server itself has gone.
signal.alarm(155)


def prompt(tokenizer, system, turns):
    # The oldest exchange goes first. What she is told about herself, and the list
    # Cami keeps for her, always stay.
    while turns:
        ids, prefix = tokenizer.encode_messages_with_prefix(
            [{"role": "system", "content": system}, *turns], reasoning_effort="low", tools=None
        )
        if len(ids) <= 3328:
            return ids, prefix
        turns = turns[2:]
    raise ValueError("Message too long")


def reply(runtime, asked):
    ids, prefix = prompt(runtime.tok, asked["system"], asked["turns"])
    parser = StreamParser([])
    budget = default_thinking_budget(768, "low")
    stream = runtime.generate_stream(ids, 768, 0.5, 0.95, budget, sys_prefix_len=prefix)
    for _, delta, stats in stream:
        if stats["completion_tokens"] >= 768:
            raise ValueError("Incomplete reply")
        for kind, text in parser.feed(delta):
            if kind == "content":
                sys.stdout.write(text)
    for kind, text in parser.finish():
        if kind == "content":
            sys.stdout.write(text)


if __name__ == "__main__":
    from fermion._neutrino2.brand import TOKENIZER_DIR
    from fermion._neutrino2.profiles import ensure_weights
    from fermion._neutrino2.runtime import ColliderRuntime, default_thinking_budget
    from fermion._neutrino2.server import StreamParser

    os.umask(0o077)
    asked = json.load(sys.stdin)
    model, draft = ensure_weights(need_spec=True, auto_download=False)
    engine = ColliderRuntime(model_path=model, tok_dir=TOKENIZER_DIR, max_seq=4096,
                             spec_path=draft, enable_spec=True, spec_mode="tree",
                             kv_mode="balanced", quiet=True)
    try:
        reply(engine, asked)
    finally:
        engine.close()
