# lookdiff

**`git diff`, but for what your app looks like.**

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/images/report-dark.png"><img src=".github/images/report-light.png" alt="The report: a shop before and after a change, with two product names that now overlap outlined in red"></picture>

[![CI](https://github.com/Goti112/lookdiff/actions/workflows/ci.yml/badge.svg)](https://github.com/Goti112/lookdiff/actions/workflows/ci.yml) · [Español](README.es.md)

You change one class in a shared component. The code diff is one line. What did it do to the other nineteen pages?

```text
$ lookdiff

  teacup · your changes vs the last commit (c8e2a3e)

  ⚠ 1 thing looks broken
    Text overlaps   every page

  ● 1 thing changed
    “See the collection” button changed color   every page

  Checked in 8 s
```

Then a report opens in your browser, with before and after side by side and lined up on what didn’t change. Press F to flip between the two, or drag a slider across them.

## What it does

It runs your app twice, once as it was in the last commit and once with your changes, follows the links from `/`, and compares every page on desktop, on mobile and, if your app has it, in dark mode.

- **Says what broke**, in words: text that overlaps, gets cut off or can't be read, content wider than the screen, images that don't load, things that vanished or got covered. If your code has an error, it shows you the error.
- **One line per cause.** If one change shows up on twelve pages, it is told once. What only got pushed down is not a change.
- **Sees what is behind the login.** Run `lookdiff --login` once, log in yourself in the window that opens, and it compares your private pages too.
- **Nothing to set up**, no account, no baseline pictures to keep.
- **Your files are never touched.** It works on temporary copies and deletes them when you close it. Nothing leaves your computer.

## Install

You need Linux or macOS, Node 20.12 or newer and Google Chrome.

```sh
npm install -g https://github.com/Goti112/lookdiff/releases/download/v0.1.0/lookdiff-0.1.0.tgz
```

Then run `lookdiff` in the folder of a Next.js or Vite app that is in a git repository and has its dependencies installed.

## Options

| | |
|---|---|
| `--base main` | compare with another commit or branch |
| `--pages /,/pricing` | look only at these pages |
| `--max 40` | how many pages to look at, at most (20 by default) |
| `--login` | log in to your app in a window; it is remembered for the next times |
| `--logout` | forget that login |
| `--no-open` | don't open the report by itself |

Leave it open while you work: press Enter, or **Check again** in the report, to look at your latest changes.

In a script or in CI it prints the result and ends with `0` (nothing broken), `1` (something looks broken) or `2` (it could not look at everything).

## How it works

```mermaid
flowchart LR
  A[last commit] --> C[copy, own dev server]
  B[your changes] --> D[copy, own dev server]
  C --> E[Chrome: picture + every element]
  D --> E
  E --> F[match the elements]
  F --> G[look again:<br>what varies by itself?]
  G --> H[one line per cause]
```

| | |
|---|---|
| [`project.ts`](src/project.ts) | makes both copies and starts them |
| [`capture.ts`](src/capture.ts) | gets a page ready and takes its picture |
| [`snapshot.ts`](src/snapshot.ts) | notes what each element is, says and looks like |
| [`match.ts`](src/match.ts), [`compare.ts`](src/compare.ts) | find the same element in both versions, and tell what changed and what broke |
| [`session.ts`](src/session.ts) | chooses the pages and puts it all together |
| [`login.ts`](src/login.ts) | keeps your login |

## Why it is made this way

- **Elements, not only pixels.** Comparing pictures says that something is different. Matching the elements of both versions says *which* one, and leaves out what only moved because something above it grew.
- **The same page has to give the same picture.** The clock of the page stands still, chance is fixed and animations go to their end. Before saying that something changed, it looks again and drops what varies by itself.
- **It never sends anything to your app.** Only `GET` requests get through, and sockets are blocked, so opening your pages doesn't place an order.
- **It never sees your password.** You type it in the window. What is kept are the cookies and storage of `localhost`, in a file of your cache folder that only you can read.

## Tests

```sh
git clone https://github.com/Goti112/lookdiff.git && cd lookdiff
npm install
npm test         # 179 tests, against real pages in Chrome
npm run bench    # 20 things that break and 10 harmless changes
```

One of the tests opens a window, so on your computer it only runs with `WINDOW=1 npm test`.

The benchmark makes one edit at a time to a sample shop. It has to find each of the 20 breakages, at the right element and with the right name, and stay silent for the 10 harmless ones. Both run on every change, on Linux and on macOS.

## Good to know

- Both versions use the database and services in your `.env`. A page that writes just by being opened will still write.
- If your app only lets you log in at its usual address, start it as always and type that address in the window that `--login` opens: the login works for the copies too. Google may refuse to log you in from that window; use another way in.
- From pages of one kind, like `/post/1` and `/post/2`, it looks at two, and tells you how many it left out.
- It does not work yet with an app inside a pnpm workspace, whose dependencies are kept outside its folder.
- A box that scrolls in place of the page, as in many dashboards, is seen whole. In smaller ones, like a table with its own scroll, what is out of sight is compared too, but the picture shows only the box.
- Live data that comes through a WebSocket is not there in either version.

## License

[MIT](LICENSE)
