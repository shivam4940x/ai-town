# Understand-Anything Bootstrap (AI & Dev Contract)

The following paths are gitignored and generated locally on each machine:

- `/skills/understand*` — junctions/symlinks pointing to `plugins/understand-anything/skills/understand*`
- `/plugins/understand-anything/packages/*/dist/` — compiled `@understand-anything/core` and `@understand-anything/dashboard` builds
- `/plugins/understand-anything/.ua/` and `/plugins/understand-anything/.understand-anything/` — generated only on demand when `/understand` analyzes a directory

## Auto-Generation Rule

If `/skills/understand*` or `plugins/understand-anything/packages/{core,dashboard}/dist/` are missing or broken, run:

```bash
bun plugins/understand-anything/bootstrap.ts
```

(Or run the full town setup `bun scripts/bootstrap.ts`, which invokes it automatically.)
