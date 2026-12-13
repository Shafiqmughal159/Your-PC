# Contributing to Your PC

Thank you for your interest in contributing to Your PC!

## Development Guidelines

1. **Monorepo Structure**: Keep shared message schemas in `packages/protocol` and cryptographic helpers in `packages/security`.
2. **Coding Standards**: Use standard modern JavaScript / TypeScript syntax.
3. **Automated Testing**: Always ensure automated unit and integration tests pass before submitting a pull request:
   ```bash
   npm test
   ```
4. **Security Awareness**: Never disable or bypass input sanitization, path boundary checks, or command risk classifications.
