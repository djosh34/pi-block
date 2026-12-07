# pi-block

A [pi](https://github.com/earendil-works/pi) extension that blocks every model provider and model not on your allowlist. Blocked models are not listed, not selectable and never called. If the allowlist is missing or malformed, pi refuses to start.

## Install

```bash
pi install git:github.com/djosh34/pi-block@v1.0.0
```

Or copy `extensions/pi-block.ts` into `~/.pi/agent/extensions/`.

## Setup

Add the `pi-block` key to `~/.pi/agent/settings.json`: provider id to a list of model ids, `"*"` for every model of that provider.

```json
{
  "pi-block": {
    "anthropic": ["claude-opus-5-5"],
    "openai-codex": ["*"]
  }
}
```

Only the global settings file is read; a project's `.pi/settings.json` cannot change the allowlist.

pi run with extensions off (`pi --no-extensions`, or with the guard removed from settings) is not guarded.
