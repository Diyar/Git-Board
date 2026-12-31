# Project rules

## Version numbers

- Most releases, including ones with small new features, raise only the last number: 0.2.0 to 0.2.1. This is what `board notes` and `board publish` do by default.
- Raise the middle number (0.2.x to 0.3.0, `board publish big`) only for a big update. If it isn't clear that an update is big, use the last number.
- Never raise the first number (to 1.0.0, `board publish major`) unless the user asks for it.
- Release with `board notes` and `board publish` (`board.cmd`, `board.sh`), not with `npm version`. Publishing releases to every user, so only run it when the user asks.
