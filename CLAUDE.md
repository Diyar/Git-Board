# Project rules

## Version numbers

- Most releases, including ones with small new features, raise only the last number: 0.2.0 to 0.2.1. Use `npm version patch -m "Release %s"`.
- Raise the middle number (0.2.x to 0.3.0, `npm version minor`) only for a big update. If it isn't clear that an update is big, use the last number.
- Never raise the first number (to 1.0.0, `npm version major`) unless the user asks for it.
- Name the release notes after the new version: `docs/releases/v<version>.md`.
