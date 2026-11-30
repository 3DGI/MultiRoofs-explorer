# Working with ui-sdk

Before using ui-sdk, follow the `ui-sdk` skill if it is installed and read
`node_modules/@ui-sdk/react/docs/llms.txt`.

When building a new component, also search
`node_modules/@ui-sdk/react/docs/core.md` by heading and read
`node_modules/@ui-sdk/react/docs/rendering.md`.

# Shared core modules

This project uses shared core modules from [3DGI/vimoc](https://github.com/3DGI/vimoc).
Make changes to those modules in the upstream `vimoc` repository when needed.

# Code checks

Always run `npm run check` after working on code. Use `npm run check:fix` to apply formatting and safe fixes, then rerun the check.
