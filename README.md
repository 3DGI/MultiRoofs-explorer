# MultiRoofs Explorer

## Lint and format

Use Node.js 24. If you use Nix, run `nix develop` to enter the development shell.

From the project root, install the locked dependencies and run the same Biome check that GitHub Actions runs on every push.

```sh
npm ci
npm run check
```

Apply formatting and safe lint fixes with `npm run check:fix`. Address any remaining diagnostics in the reported files, then run `npm run check` again before pushing.
