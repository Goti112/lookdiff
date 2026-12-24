# lookdiff

**`git diff`, but for what your app looks like.**

You change one class in a shared component. The code diff is one line. What did it do to the other nineteen pages?

```sh
npx lookdiff
```

```text
  my-shop · your changes vs the last commit (4b7b508)

  ⚠ 1 thing looks broken
    Text overlaps                    5 pages

  ● 1 thing changed
    “Sign up” link changed color     every page

  ✓ 6 pages look the same
```

Then a report opens in your browser, with before and after side by side and lined up on what didn’t change, so you see what did. Press F to flip between the two, or drag a slider across them.

## What it does

It runs your app twice, once as it was in the last commit and once with your changes, follows the links from `/`, and compares every page on desktop, on mobile and, if your app has it, in dark mode.

- **Says what broke**, in words: text that overlaps, gets cut off or can't be read, content wider than the screen, images that don't load, things that vanished or got covered. If your code has an error, it shows you the error.
- **One line per cause.** If one change shows up on twelve pages, it is told once. What only got pushed down is not a change.
- **Nothing to set up**, no account, no baseline pictures to keep.
- **Your files are never touched.** It works on temporary copies and deletes them when you close it. Nothing leaves your computer.

## You need

- A Next.js or Vite app in a git repository, with its dependencies installed
- Node 20.12 or newer, and Google Chrome
- Linux or macOS

## Options

| | |
|---|---|
| `--base main` | compare with another commit or branch |
| `--pages /,/pricing` | look only at these pages |
| `--max 40` | how many pages to look at, at most (20 by default) |
| `--no-open` | don't open the report by itself |

Leave it open while you work: press Enter, or **Check again** in the report, to look at your latest changes.

## Good to know

- Both versions use the database and services in your `.env`. lookdiff blocks everything the page tries to send, but a page that writes just by being opened will still write.
- It only sees pages anyone can open. Pages behind a login come later; it tells you which ones it skipped.
- From pages of one kind, like `/post/1` and `/post/2`, it looks at two, and tells you how many it left out.
- It does not work yet with an app inside a pnpm workspace, whose dependencies are kept outside its folder.
- A box that scrolls in place of the page, as in many dashboards, is seen whole. In smaller ones, like a table with its own scroll, what is out of sight is compared too, but the picture shows only the box.
- Live data that comes through a WebSocket is not there in either version: sockets are blocked too.
- In a script or in CI it prints the result and ends with `0` (nothing broken), `1` (something looks broken) or `2` (it could not look at everything).

## License

MIT
